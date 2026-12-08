package `in`.jicops.app

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.ParcelUuid
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue

/** BLE GATT transport only. Authentication/decryption is performed by crypto.ts before trust or relay. */
@SuppressLint("MissingPermission")
class BleMeshManager(
    private val context: Context,
    private val onState: (String) -> Unit,
    private val onEnvelope: (JSONObject, String, Int) -> Unit,
) {
    companion object {
        val SERVICE_UUID: UUID = UUID.fromString("c61c7f3a-8b4d-4d75-a2e8-5c7e7d4c1000")
        val PACKET_UUID: UUID = UUID.fromString("c61c7f3a-8b4d-4d75-a2e8-5c7e7d4c1001")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val FRAME_VERSION = 1
        private const val FRAME_HEADER = 14
        private const val MAX_PACKET_BYTES = 256 * 1024
        private const val MAX_TRANSFERS = 64
        private const val TRANSFER_TIMEOUT_MS = 60_000L
    }

    data class Peer(val id: String, var lastSeenAt: Long, var rssi: Int = 0, var connected: Boolean = false)
    private data class Transfer(val total: Int, val count: Int, val hopCount: Int, val chunks: Array<ByteArray?>, var received: Int, val createdAt: Long)

    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
    private val adapter: BluetoothAdapter? get() = manager.adapter
    private var gattServer: BluetoothGattServer? = null
    private var running = false
    private val peers = ConcurrentHashMap<String, Peer>()
    private val clients = ConcurrentHashMap<String, BluetoothGatt>()
    private val ready = ConcurrentHashMap.newKeySet<String>()
    private val mtuByPeer = ConcurrentHashMap<String, Int>()
    private val subscriptions = ConcurrentHashMap.newKeySet<BluetoothDevice>()
    private val writeQueues = ConcurrentHashMap<String, ConcurrentLinkedQueue<ByteArray>>()
    private val activeTransfers = ConcurrentHashMap<String, Transfer>()
    private var packetCharacteristic: BluetoothGattCharacteristic? = null

    private val advertiserCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) { onState("discovering") }
        override fun onStartFailure(errorCode: Int) { onState("degraded") }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val device = result.device ?: return
            val key = device.address
            val peer = peers.getOrPut(key) { Peer(key, System.currentTimeMillis()) }
            peer.lastSeenAt = System.currentTimeMillis()
            peer.rssi = result.rssi
            if (!clients.containsKey(key) && clients.size < 4) connect(device)
        }
        override fun onScanFailed(errorCode: Int) { onState("degraded") }
    }

    private val serverCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
            val peer = peers.getOrPut(device.address) { Peer(device.address, System.currentTimeMillis()) }
            peer.connected = newState == BluetoothProfile.STATE_CONNECTED
            if (!peer.connected) subscriptions.remove(device)
        }

        override fun onDescriptorWriteRequest(device: BluetoothDevice, requestId: Int, descriptor: BluetoothGattDescriptor, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray) {
            if (descriptor.uuid == CCCD_UUID && value.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)) subscriptions.add(device)
            if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
        }

        override fun onCharacteristicWriteRequest(device: BluetoothDevice, requestId: Int, characteristic: BluetoothGattCharacteristic, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray) {
            if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
            if (characteristic.uuid == PACKET_UUID) acceptFrame(device.address, value, device)
        }
    }

    private val clientCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            val key = gatt.device.address
            if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
                ready.remove(key); clients.remove(key); gatt.close()
                peers[key]?.connected = false
                return
            }
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                peers.getOrPut(key) { Peer(key, System.currentTimeMillis()) }.connected = true
                gatt.requestMtu(247)
                gatt.discoverServices()
            }
        }

        override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) { if (status == BluetoothGatt.GATT_SUCCESS) mtuByPeer[gatt.device.address] = mtu }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) return
            val characteristic = gatt.getService(SERVICE_UUID)?.getCharacteristic(PACKET_UUID) ?: return
            packetCharacteristic = characteristic
            gatt.setCharacteristicNotification(characteristic, true)
            val descriptor = characteristic.getDescriptor(CCCD_UUID) ?: run { ready.add(gatt.device.address); pump(gatt); return }
            descriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            gatt.writeDescriptor(descriptor)
        }

        override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                ready.add(gatt.device.address)
                peers[gatt.device.address]?.connected = true
                pump(gatt)
                onState("connected")
            }
        }

        override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                writeQueues[gatt.device.address]?.clear()
                ready.remove(gatt.device.address)
                onState("degraded")
                return
            }
            pump(gatt)
        }

        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
            characteristic.value?.let { acceptFrame(gatt.device.address, it, gatt.device) }
        }

        override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, value: ByteArray) {
            acceptFrame(gatt.device.address, value, gatt.device)
        }
    }

    fun isAvailable(): Boolean = adapter?.isEnabled == true && adapter?.bluetoothLeScanner != null && adapter?.bluetoothLeAdvertiser != null

    fun start() {
        if (running) return
        val bt = adapter ?: throw IllegalStateException("Bluetooth is unavailable")
        if (!bt.isEnabled) throw IllegalStateException("Bluetooth is turned off")
        val server = manager.openGattServer(context, serverCallback) ?: throw IllegalStateException("Could not open BLE GATT server")
        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        val characteristic = BluetoothGattCharacteristic(
            PACKET_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_WRITE,
        )
        characteristic.addDescriptor(BluetoothGattDescriptor(CCCD_UUID, BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE))
        service.addCharacteristic(characteristic)
        if (!server.addService(service)) { server.close(); throw IllegalStateException("Could not register JICOPS GATT service") }
        gattServer = server
        packetCharacteristic = characteristic
        val settings = AdvertiseSettings.Builder().setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM).setConnectable(true).build()
        val data = AdvertiseData.Builder().setIncludeDeviceName(false).addServiceUuid(ParcelUuid(SERVICE_UUID)).build()
        bt.bluetoothLeAdvertiser?.startAdvertising(settings, data, advertiserCallback)
            ?: throw IllegalStateException("BLE advertising is unavailable on this device")
        val filters = listOf(ScanFilter.Builder().setServiceUuid(ParcelUuid(SERVICE_UUID)).build())
        val scanSettings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        bt.bluetoothLeScanner?.startScan(filters, scanSettings, scanCallback)
            ?: throw IllegalStateException("BLE scanning is unavailable on this device")
        running = true
        onState("discovering")
    }

    fun stop() {
        if (!running) return
        runCatching { adapter?.bluetoothLeScanner?.stopScan(scanCallback) }
        runCatching { adapter?.bluetoothLeAdvertiser?.stopAdvertising(advertiserCallback) }
        clients.values.forEach { runCatching { it.disconnect(); it.close() } }
        clients.clear(); ready.clear(); subscriptions.clear(); writeQueues.clear(); activeTransfers.clear(); mtuByPeer.clear()
        runCatching { gattServer?.clearServices(); gattServer?.close() }
        gattServer = null; packetCharacteristic = null; running = false
        onState("stopped")
    }

    fun getPeers(): List<Peer> = peers.values.filter { System.currentTimeMillis() - it.lastSeenAt < 120_000L }.map { it.copy(id = peerToken(it.id)) }

    fun send(envelope: JSONObject, hopCount: Int = 0, excludePeerToken: String? = null): Boolean {
        val bytes = envelope.toString().toByteArray(Charsets.UTF_8)
        require(bytes.size in 1..MAX_PACKET_BYTES) { "Mesh envelope is too large" }
        require(hopCount in 0..6) { "Invalid mesh relay hop count" }
        val targets = ready.mapNotNull { clients[it] }.filter { excludePeerToken == null || peerToken(it.device.address) != excludePeerToken }
        if (targets.isEmpty()) return false
        val eventId = envelope.optJSONObject("header")?.optString("eventId").orEmpty()
        val transferId = eventId.replace("-", "").take(8).toLongOrNull(16)?.toInt() ?: bytes.contentHashCode()
        targets.forEach { gatt -> enqueueTransfer(gatt, transferId, bytes, hopCount) }
        return true // means GATT writes queued to at least one discovered peer, not end-recipient delivery
    }

    private fun enqueueTransfer(gatt: BluetoothGatt, transferId: Int, bytes: ByteArray, hopCount: Int) {
        val mtu = maxOf(23, mtuByPeer[gatt.device.address] ?: 23)
        val payloadSize = maxOf(1, mtu - 3 - FRAME_HEADER)
        val count = (bytes.size + payloadSize - 1) / payloadSize
        val queue = writeQueues.getOrPut(gatt.device.address) { ConcurrentLinkedQueue() }
        for (index in 0 until count) {
            val from = index * payloadSize
            val to = minOf(bytes.size, from + payloadSize)
            val frame = ByteBuffer.allocate(FRAME_HEADER + to - from).order(ByteOrder.BIG_ENDIAN)
                .put(FRAME_VERSION.toByte()).put(hopCount.toByte()).putInt(transferId).putShort(index.toShort()).putShort(count.toShort()).putInt(bytes.size).put(bytes, from, to - from).array()
            queue.add(frame)
        }
        pump(gatt)
    }

    private fun pump(gatt: BluetoothGatt) {
        if (!ready.contains(gatt.device.address)) return
        val queue = writeQueues[gatt.device.address] ?: return
        if (queue.isEmpty()) return
        val characteristic = gatt.getService(SERVICE_UUID)?.getCharacteristic(PACKET_UUID) ?: return
        val frame = queue.poll() ?: return
        if (Build.VERSION.SDK_INT >= 33) {
            val result = gatt.writeCharacteristic(characteristic, frame, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)
            if (result != android.bluetooth.BluetoothStatusCodes.SUCCESS) { queue.clear(); ready.remove(gatt.device.address) }
        } else {
            @Suppress("DEPRECATION")
            run {
                characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                characteristic.value = frame
                if (!gatt.writeCharacteristic(characteristic)) { queue.clear(); ready.remove(gatt.device.address) }
            }
        }
    }

    private fun acceptFrame(peerId: String, frame: ByteArray, device: BluetoothDevice) {
        if (frame.size < FRAME_HEADER || frame[0].toInt() != FRAME_VERSION) return
        val buffer = ByteBuffer.wrap(frame).order(ByteOrder.BIG_ENDIAN)
        buffer.get()
        val hopCount = buffer.get().toInt() and 0xff
        if (hopCount !in 0..6) return
        val transferId = buffer.int
        val index = buffer.short.toInt() and 0xffff
        val count = buffer.short.toInt() and 0xffff
        val total = buffer.int
        if (count !in 1..20_000 || index !in 0 until count || total !in 1..MAX_PACKET_BYTES) return
        val key = "$peerId:$transferId"
        val transfer = activeTransfers.compute(key) { _, existing ->
            if (existing == null || existing.count != count || existing.total != total || existing.hopCount != hopCount) Transfer(total, count, hopCount, arrayOfNulls(count), 0, System.currentTimeMillis()) else existing
        } ?: return
        if (transfer.chunks[index] == null) {
            val chunk = ByteArray(buffer.remaining()); buffer.get(chunk)
            transfer.chunks[index] = chunk; transfer.received++
        }
        activeTransfers.entries.removeIf { System.currentTimeMillis() - it.value.createdAt > TRANSFER_TIMEOUT_MS }
        if (activeTransfers.size > MAX_TRANSFERS) activeTransfers.keys.take(activeTransfers.size - MAX_TRANSFERS).forEach(activeTransfers::remove)
        if (transfer.received != transfer.count) return
        val joined = ByteArray(transfer.total)
        var offset = 0
        for (chunk in transfer.chunks) {
            val part = chunk ?: return
            if (offset + part.size > joined.size) { activeTransfers.remove(key); return }
            System.arraycopy(part, 0, joined, offset, part.size); offset += part.size
        }
        activeTransfers.remove(key)
        if (offset != transfer.total) return
        val parsed = runCatching { JSONObject(String(joined, Charsets.UTF_8)) }.getOrNull() ?: return
        onEnvelope(parsed, peerToken(peerId), transfer.hopCount)
        peers.getOrPut(peerId) { Peer(peerId, System.currentTimeMillis()) }.lastSeenAt = System.currentTimeMillis()
    }

    private fun peerToken(address: String): String {
        val digest = java.security.MessageDigest.getInstance("SHA-256").digest(address.toByteArray(Charsets.UTF_8))
        return "p-" + android.util.Base64.encodeToString(digest.copyOfRange(0, 6), android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING)
    }

    private fun connect(device: BluetoothDevice) {
        runCatching {
            val gatt = if (Build.VERSION.SDK_INT >= 23) device.connectGatt(context, false, clientCallback, BluetoothDevice.TRANSPORT_LE) else device.connectGatt(context, false, clientCallback)
            clients[device.address] = gatt
        }
    }
}
