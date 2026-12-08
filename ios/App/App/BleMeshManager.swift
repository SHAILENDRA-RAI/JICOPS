import Foundation
import CoreBluetooth

/// Application-level BLE/GATT transport. It moves opaque, signed envelopes only.
/// Certificate, signature, group and replay verification must happen in crypto.ts.
final class BleMeshManager: NSObject, CBCentralManagerDelegate, CBPeripheralManagerDelegate, CBPeripheralDelegate {
    static let serviceUUID = CBUUID(string: "C61C7F3A-8B4D-4D75-A2E8-5C7E7D4C1000")
    static let packetUUID = CBUUID(string: "C61C7F3A-8B4D-4D75-A2E8-5C7E7D4C1001")
    private let frameHeader = 14
    private let maxPacket = 256 * 1024
    private let transferTimeout: TimeInterval = 60

    struct Peer {
        let id: String
        var lastSeenAt: Date
        var rssi: Int
        var connected: Bool
    }

    private struct Transfer {
        let total: Int
        let count: Int
        var chunks: [Data?]
        var received: Int
        let createdAt: Date
        let hopCount: Int
    }

    private var central: CBCentralManager!
    private var peripheralManager: CBPeripheralManager!
    private var packetCharacteristic: CBMutableCharacteristic?
    private var discovered: [UUID: CBPeripheral] = [:]
    private var ready: Set<UUID> = []
    private var peers: [String: Peer] = [:]
    private var queues: [UUID: [Data]] = [:]
    private var activeTransfers: [String: Transfer] = [:]
    private var running = false
    private var restorationAllowed = false
    private let onState: (String) -> Void
    private let onEnvelope: ([String: Any], String, Int) -> Void

    init(onState: @escaping (String) -> Void, onEnvelope: @escaping ([String: Any], String, Int) -> Void) {
        self.onState = onState
        self.onEnvelope = onEnvelope
        super.init()
        central = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionRestoreIdentifierKey: "in.jicops.mesh.central"])
        peripheralManager = CBPeripheralManager(delegate: self, queue: .main, options: [CBPeripheralManagerOptionRestoreIdentifierKey: "in.jicops.mesh.peripheral"])
    }

    var isAvailable: Bool { central.state == .poweredOn && peripheralManager.state == .poweredOn }
    var isInitializing: Bool {
        central.state == .unknown || central.state == .resetting ||
        peripheralManager.state == .unknown || peripheralManager.state == .resetting
    }

    func setRestoreAllowed(_ allowed: Bool) {
        restorationAllowed = allowed
        if !allowed { stop() }
    }

    func start() throws {
        guard isAvailable else { throw NSError(domain: "JicopsMesh", code: 1, userInfo: [NSLocalizedDescriptionKey: "Bluetooth is not powered on or authorised"]) }
        running = true
        startCentralAndPeripheral()
    }

    func stop() {
        running = false
        central.stopScan()
        peripheralManager.stopAdvertising()
        peripheralManager.removeAllServices()
        for peripheral in discovered.values { central.cancelPeripheralConnection(peripheral) }
        ready.removeAll(); discovered.removeAll(); queues.removeAll(); activeTransfers.removeAll()
        onState("stopped")
    }

    func getPeers() -> [[String: Any]] {
        return peers.values.filter { Date().timeIntervalSince($0.lastSeenAt) < 120 }.map {
            ["fingerprint": peerToken(UUID(uuidString: $0.id) ?? UUID()), "verified": false,
             "lastSeenAt": ISO8601DateFormatter().string(from: $0.lastSeenAt), "rssi": $0.rssi]
        }
    }

    func send(_ envelope: [String: Any], hopCount: Int = 0, excludePeerToken: String? = nil) -> Bool {
        guard running, (0...6).contains(hopCount), let data = try? JSONSerialization.data(withJSONObject: envelope), data.count > 0, data.count <= maxPacket else { return false }
        let header = envelope["header"] as? [String: Any]
        let eventId = (header?["eventId"] as? String ?? UUID().uuidString).replacingOccurrences(of: "-", with: "")
        let transferId = UInt32(eventId.prefix(8), radix: 16) ?? UInt32(truncatingIfNeeded: data.hashValue)
        let targets = ready.compactMap { discovered[$0] }.filter { excludePeerToken == nil || peerToken($0.identifier) != excludePeerToken }
        guard !targets.isEmpty else { return false }
        for peripheral in targets { enqueue(data, transferId: transferId, hopCount: hopCount, to: peripheral) }
        // This reports BLE write scheduling, not recipient delivery or acknowledgement.
        return true
    }

    private func startCentralAndPeripheral() {
        guard running else { return }
        if central.state == .poweredOn { central.scanForPeripherals(withServices: [Self.serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]) }
        if peripheralManager.state == .poweredOn {
            peripheralManager.removeAllServices()
            let characteristic = CBMutableCharacteristic(type: Self.packetUUID,
                properties: [.write, .writeWithoutResponse, .notify], value: nil, permissions: [.writeable])
            let service = CBMutableService(type: Self.serviceUUID, primary: true)
            service.characteristics = [characteristic]
            packetCharacteristic = characteristic
            peripheralManager.add(service)
        }
        onState("discovering")
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if running { startCentralAndPeripheral() }
        else if central.state != .poweredOn { onState("unavailable") }
    }

    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        guard restorationAllowed else { central.stopScan(); return }
        running = true
        let restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? []
        for peripheral in restored {
            discovered[peripheral.identifier] = peripheral
            peripheral.delegate = self
            if peripheral.state == .connected { peripheral.discoverServices([Self.serviceUUID]) }
            else { central.connect(peripheral, options: nil) }
        }
        if central.state == .poweredOn { central.scanForPeripherals(withServices: [Self.serviceUUID], options: [CBCentralManagerScanOptionAllowDuplicatesKey: false]) }
        onState("discovering")
    }

    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        if running { startCentralAndPeripheral() }
        else if peripheral.state != .poweredOn { onState("unavailable") }
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        guard running, error == nil else { onState("degraded"); return }
        peripheralManager.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID]])
    }

    func peripheralManagerDidStartAdvertising(_ peripheral: CBPeripheralManager, error: Error?) {
        if error != nil { onState("degraded") }
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, willRestoreState dict: [String: Any]) {
        guard restorationAllowed else { peripheral.stopAdvertising(); peripheral.removeAllServices(); return }
        running = true
        if let services = dict[CBPeripheralManagerRestoredStateServicesKey] as? [CBMutableService] {
            for service in services where service.uuid == Self.serviceUUID {
                packetCharacteristic = service.characteristics?.first(where: { $0.uuid == Self.packetUUID }) as? CBMutableCharacteristic
            }
        }
        if peripheral.state == .poweredOn {
            if packetCharacteristic == nil { startCentralAndPeripheral() }
            else if peripheral.isAdvertising == false { peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [Self.serviceUUID]]) }
        }
        onState("discovering")
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        discovered[peripheral.identifier] = peripheral
        peers[peripheral.identifier.uuidString] = Peer(id: peripheral.identifier.uuidString, lastSeenAt: Date(), rssi: RSSI.intValue, connected: false)
        peripheral.delegate = self
        if peripheral.state == .disconnected { central.connect(peripheral, options: nil) }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.delegate = self
        peripheral.discoverServices([Self.serviceUUID])
        peers[peripheral.identifier.uuidString]?.connected = true
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        ready.remove(peripheral.identifier)
        peers[peripheral.identifier.uuidString]?.connected = false
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        ready.remove(peripheral.identifier)
        peers[peripheral.identifier.uuidString]?.connected = false
        if running { central.connect(peripheral, options: nil) }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard error == nil, let service = peripheral.services?.first(where: { $0.uuid == Self.serviceUUID }) else { return }
        peripheral.discoverCharacteristics([Self.packetUUID], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard error == nil, let characteristic = service.characteristics?.first(where: { $0.uuid == Self.packetUUID }) else { return }
        peripheral.setNotifyValue(true, for: characteristic)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, characteristic.isNotifying else { return }
        ready.insert(peripheral.identifier)
        onState("connected")
        pump(peripheral)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil, let value = characteristic.value else { return }
        acceptFrame(value, peerId: peripheral.identifier.uuidString)
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard error == nil else { ready.remove(peripheral.identifier); onState("degraded"); return }
        pump(peripheral)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for request in requests {
            if request.characteristic.uuid == Self.packetUUID, let value = request.value {
                acceptFrame(value, peerId: request.central.identifier.uuidString)
            }
            peripheralManager.respond(to: request, withResult: .success)
        }
    }

    private func enqueue(_ data: Data, transferId: UInt32, hopCount: Int, to peripheral: CBPeripheral) {
        guard let characteristic = peripheral.services?.first(where: { $0.uuid == Self.serviceUUID })?.characteristics?.first(where: { $0.uuid == Self.packetUUID }) else { return }
        let payloadSize = max(1, peripheral.maximumWriteValueLength(for: .withResponse) - frameHeader)
        let count = (data.count + payloadSize - 1) / payloadSize
        var frames: [Data] = []
        for index in 0..<count {
            let start = index * payloadSize
            let end = min(data.count, start + payloadSize)
            var frame = Data([1, UInt8(hopCount)])
            frame.appendUInt32(transferId)
            frame.appendUInt16(UInt16(index))
            frame.appendUInt16(UInt16(count))
            frame.appendUInt32(UInt32(data.count))
            frame.append(data.subdata(in: start..<end))
            frames.append(frame)
        }
        queues[peripheral.identifier, default: []].append(contentsOf: frames)
        pump(peripheral, characteristic: characteristic)
    }

    private func pump(_ peripheral: CBPeripheral, characteristic supplied: CBCharacteristic? = nil) {
        guard ready.contains(peripheral.identifier), let characteristic = supplied ?? peripheral.services?.first(where: { $0.uuid == Self.serviceUUID })?.characteristics?.first(where: { $0.uuid == Self.packetUUID }) else { return }
        guard var queue = queues[peripheral.identifier], !queue.isEmpty else { return }
        let frame = queue.removeFirst()
        queues[peripheral.identifier] = queue
        peripheral.writeValue(frame, for: characteristic, type: .withResponse)
    }

    private func acceptFrame(_ frame: Data, peerId: String) {
        guard frame.count >= frameHeader, frame[frame.startIndex] == 1 else { return }
        var cursor = 1
        let hopCount = Int(frame[cursor]); cursor += 1
        guard (0...6).contains(hopCount), let transferId = frame.readUInt32(at: &cursor), let index = frame.readUInt16(at: &cursor),
              let count = frame.readUInt16(at: &cursor), let total = frame.readUInt32(at: &cursor) else { return }
        guard count > 0, count <= 20_000, index < count, total > 0, total <= maxPacket else { return }
        let key = "\(peerId):\(transferId)"
        var transfer = activeTransfers[key] ?? Transfer(total: Int(total), count: Int(count), chunks: Array(repeating: nil, count: Int(count)), received: 0, createdAt: Date(), hopCount: hopCount)
        guard transfer.total == Int(total), transfer.count == Int(count), transfer.hopCount == hopCount else { activeTransfers.removeValue(forKey: key); return }
        if transfer.chunks[Int(index)] == nil {
            transfer.chunks[Int(index)] = frame.subdata(in: cursor..<frame.endIndex)
            transfer.received += 1
        }
        activeTransfers[key] = transfer
        activeTransfers = activeTransfers.filter { Date().timeIntervalSince($0.value.createdAt) < transferTimeout }
        if activeTransfers.count > 64 { activeTransfers.removeValue(forKey: activeTransfers.keys.first!) }
        guard transfer.received == transfer.count else { return }
        var data = Data()
        for chunk in transfer.chunks { guard let chunk = chunk else { return }; data.append(chunk) }
        activeTransfers.removeValue(forKey: key)
        guard data.count == transfer.total,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        peers[peerId]?.lastSeenAt = Date()
        onEnvelope(object, peerToken(UUID(uuidString: peerId) ?? UUID()), hopCount)
    }

    private func peerToken(_ id: UUID) -> String {
        // CoreBluetooth's per-peer UUID is local to this device; do not advertise it.
        return "p-" + id.uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(12)
    }
}

private extension Data {
    mutating func appendUInt16(_ value: UInt16) { var big = value.bigEndian; Swift.withUnsafeBytes(of: &big) { append(contentsOf: $0) } }
    mutating func appendUInt32(_ value: UInt32) { var big = value.bigEndian; Swift.withUnsafeBytes(of: &big) { append(contentsOf: $0) } }
    func readUInt16(at cursor: inout Int) -> UInt16? { guard count >= cursor + 2 else { return nil }; let v = self[cursor..<cursor+2].reduce(UInt16(0)) { ($0 << 8) | UInt16($1) }; cursor += 2; return v }
    func readUInt32(at cursor: inout Int) -> UInt32? { guard count >= cursor + 4 else { return nil }; let v = self[cursor..<cursor+4].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }; cursor += 4; return v }
}
