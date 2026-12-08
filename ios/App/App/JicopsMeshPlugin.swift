import Foundation
import Capacitor
import CoreBluetooth
import Security

@objc(JicopsMeshPlugin)
public final class JicopsMeshPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JicopsMeshPlugin"
    public let jsName = "JicopsMesh"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPeers", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getIdentity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signBytes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deriveSharedSecret", returnType: CAPPluginReturnPromise),
    ]

    private var manager: BleMeshManager?
    private let preferences = UserDefaults.standard

    public override func load() {
        // Do not instantiate CoreBluetooth for members who have never opted in.
        // A previously consented, still-certified session is recreated early so
        // CoreBluetooth state restoration can be offered after an app restart.
        ensureManagerIfConsented()
    }

    private func ensureManagerIfConsented() {
        let expiry = ISO8601DateFormatter().date(from: preferences.string(forKey: "jicops.mesh.certificateExpiresAt") ?? "") ?? .distantPast
        let allowed = preferences.bool(forKey: "jicops.mesh.consent") && preferences.bool(forKey: "jicops.mesh.securityReady") && expiry > Date()
        guard allowed else { return }
        if manager == nil {
            manager = BleMeshManager(onState: { [weak self] state in
                self?.notifyListeners("meshStateChanged", data: ["state": state])
            }, onEnvelope: { [weak self] envelope, peer, hopCount in
                self?.notifyListeners("meshMessageReceived", data: [
                    "envelope": envelope,
                    "receivedAt": ISO8601DateFormatter().string(from: Date()),
                    "peerFingerprint": peer,
                    "hopCount": hopCount,
                ])
            })
        }
        manager?.setRestoreAllowed(true)
    }

    @objc func getCapabilities(_ call: CAPPluginCall) {
        resolveCapabilities(call, remainingPolls: 24)
    }

    private func resolveCapabilities(_ call: CAPPluginCall, remainingPolls: Int) {
        let secure = preferences.bool(forKey: "jicops.mesh.consent") && preferences.bool(forKey: "jicops.mesh.securityReady") &&
            (ISO8601DateFormatter().date(from: preferences.string(forKey: "jicops.mesh.certificateExpiresAt") ?? "") ?? .distantPast) > Date()
        if manager?.isAvailable != true, manager?.isInitializing == true, remainingPolls > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
                self?.resolveCapabilities(call, remainingPolls: remainingPolls - 1)
            }
            return
        }
        let powered = manager?.isAvailable == true
        call.resolve([
            "supported": secure && powered,
            "canAdvertise": powered,
            "canScan": powered,
            "canBackground": false,
            "platform": "ios",
            "limitation": !powered ? "Bluetooth is unavailable, unauthorised or switched off. Confirm the iOS Bluetooth permission and ensure Bluetooth is powered on." : (!secure ? "Mesh remains gated until the member explicitly opts in and a valid server certificate is installed." : "BLE transport is available; background execution and recipient delivery remain OS-controlled."),
        ])
    }

    @objc func requestPermissions(_ call: CAPPluginCall) {
        // This method is reached only after the explicit Mesh Mode opt-in and
        // successful certificate provisioning in the TypeScript session flow.
        guard let manager = manager else { call.resolve(["granted": false, "missing": ["mesh-consent-or-certificate"]]); return }
        if manager.isAvailable { call.resolve(["granted": true, "missing": []]) }
        else { call.resolve(["granted": false, "missing": ["Bluetooth permission or Bluetooth power"]]) }
    }

    @objc func configure(_ call: CAPPluginCall) {
        let consent = call.getBool("consent") ?? false
        let securityReady = call.getBool("securityReady") ?? false
        let fingerprint = call.getString("deviceFingerprint") ?? ""
        let expiry = call.getString("certificateExpiresAt") ?? ""
        if securityReady && (!consent || fingerprint.isEmpty || expiry.isEmpty) {
            call.reject("A valid explicit opt-in, device fingerprint and certificate expiry are required")
            return
        }
        preferences.set(consent, forKey: "jicops.mesh.consent")
        preferences.set(securityReady, forKey: "jicops.mesh.securityReady")
        preferences.set(fingerprint, forKey: "jicops.mesh.deviceFingerprint")
        preferences.set(expiry, forKey: "jicops.mesh.certificateExpiresAt")
        if consent && securityReady {
            ensureManagerIfConsented()
        } else {
            manager?.setRestoreAllowed(false)
        }
        call.resolve(["configured": true])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard preferences.bool(forKey: "jicops.mesh.consent"), preferences.bool(forKey: "jicops.mesh.securityReady"),
              (ISO8601DateFormatter().date(from: preferences.string(forKey: "jicops.mesh.certificateExpiresAt") ?? "") ?? .distantPast) > Date() else {
            call.resolve(["state": "unavailable"]); return
        }
        do { try manager?.start(); call.resolve(["state": "discovering"]) }
        catch { call.reject(error.localizedDescription) }
    }

    @objc func stop(_ call: CAPPluginCall) { manager?.stop(); call.resolve(["state": "stopped"]) }

    @objc func send(_ call: CAPPluginCall) {
        guard preferences.bool(forKey: "jicops.mesh.consent"), preferences.bool(forKey: "jicops.mesh.securityReady") else {
            call.reject("Mesh is not securely provisioned"); return
        }
        guard let envelope = call.getObject("envelope") else { call.reject("envelope is required"); return }
        call.resolve(["acceptedByNearbyPeer": manager?.send(envelope, hopCount: call.getInt("hopCount") ?? 0, excludePeerToken: call.getString("excludePeerFingerprint")) ?? false])
    }

    @objc func getPeers(_ call: CAPPluginCall) { call.resolve(["peers": manager?.getPeers() ?? []]) }

    @objc func getIdentity(_ call: CAPPluginCall) {
        do {
            let signing = try getOrCreateSecureEnclaveKey(tag: "in.jicops.mesh.sign.v1")
            let agreement = try getOrCreateSecureEnclaveKey(tag: "in.jicops.mesh.agree.v1")
            let signingPublic = try publicPoint(signing)
            let agreementPublic = try publicPoint(agreement)
            var deviceId = preferences.string(forKey: "jicops.mesh.deviceId")
            if deviceId == nil { deviceId = UUID().uuidString.lowercased(); preferences.set(deviceId, forKey: "jicops.mesh.deviceId") }
            call.resolve(["deviceId": deviceId!, "signingPublicKey": base64URL(signingPublic), "agreementPublicKey": base64URL(agreementPublic)])
        } catch { call.reject("Secure Enclave mesh identity could not be created. Run on a physical supported device.", error.localizedDescription) }
    }

    @objc func signBytes(_ call: CAPPluginCall) {
        do {
            let input = try decodeBase64URL(call.getString("data") ?? "")
            let key = try getOrCreateSecureEnclaveKey(tag: "in.jicops.mesh.sign.v1")
            var error: Unmanaged<CFError>?
            guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, input as CFData, &error) as Data? else {
                throw error?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 2)
            }
            call.resolve(["signature": base64URL(derToRaw(signature))])
        } catch { call.reject("Mesh signing failed", error.localizedDescription) }
    }

    @objc func deriveSharedSecret(_ call: CAPPluginCall) {
        do {
            let raw = try decodeBase64URL(call.getString("peerPublicKey") ?? "")
            guard raw.count == 65, raw.first == 0x04 else { throw NSError(domain: "JicopsMesh", code: 3, userInfo: [NSLocalizedDescriptionKey: "Invalid P-256 peer public key"]) }
            let attributes: [String: Any] = [
                kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
                kSecAttrKeyClass as String: kSecAttrKeyClassPublic,
                kSecAttrKeySizeInBits as String: 256,
            ]
            var error: Unmanaged<CFError>?
            guard let peer = SecKeyCreateWithData(raw as CFData, attributes as CFDictionary, &error) else {
                throw error?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 4)
            }
            let own = try getOrCreateSecureEnclaveKey(tag: "in.jicops.mesh.agree.v1")
            guard let secret = SecKeyCopyKeyExchangeResult(own, .ecdhKeyExchangeStandard, peer, [:] as CFDictionary, &error) as Data? else {
                throw error?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 5)
            }
            call.resolve(["sharedSecret": base64URL(secret)])
        } catch { call.reject("Mesh ECDH failed", error.localizedDescription) }
    }

    private func getOrCreateSecureEnclaveKey(tag: String) throws -> SecKey {
        let tagData = Data(tag.utf8)
        let query: [String: Any] = [
            kSecClass as String: kSecClassKey,
            kSecAttrApplicationTag as String: tagData,
            kSecAttrKeyClass as String: kSecAttrKeyClassPrivate,
            kSecReturnRef as String: true,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecSuccess, let key = item as? SecKey { return key }
        guard status == errSecItemNotFound else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
        var accessError: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, &accessError) else {
            throw accessError?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 6)
        }
        let attributes: [String: Any] = [
            kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
            kSecAttrKeySizeInBits as String: 256,
            kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
            kSecPrivateKeyAttrs as String: [
                kSecAttrIsPermanent as String: true,
                kSecAttrApplicationTag as String: tagData,
                kSecAttrAccessControl as String: access,
            ],
        ]
        var error: Unmanaged<CFError>?
        guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
            throw error?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 7, userInfo: [NSLocalizedDescriptionKey: "Secure Enclave is unavailable"])
        }
        return key
    }

    private func publicPoint(_ privateKey: SecKey) throws -> Data {
        guard let publicKey = SecKeyCopyPublicKey(privateKey) else { throw NSError(domain: "JicopsMesh", code: 8) }
        var error: Unmanaged<CFError>?
        guard let data = SecKeyCopyExternalRepresentation(publicKey, &error) as Data? else {
            throw error?.takeRetainedValue() ?? NSError(domain: "JicopsMesh", code: 9)
        }
        return data
    }

    private func decodeBase64URL(_ value: String) throws -> Data {
        let normalized = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        guard let data = Data(base64Encoded: normalized + String(repeating: "=", count: (4 - normalized.count % 4) % 4)) else {
            throw NSError(domain: "JicopsMesh", code: 10, userInfo: [NSLocalizedDescriptionKey: "Invalid base64url value"])
        }
        return data
    }

    private func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private func derToRaw(_ der: Data) -> Data {
        let bytes = [UInt8](der)
        guard bytes.count > 8, bytes[0] == 0x30 else { return der }
        var index = 2
        if bytes[1] & 0x80 != 0 { index = 2 + Int(bytes[1] & 0x7f) }
        guard index < bytes.count, bytes[index] == 0x02 else { return der }
        index += 1; let rLength = Int(bytes[index]); index += 1
        let r = Array(bytes[index..<min(index + rLength, bytes.count)]); index += rLength
        guard index + 2 <= bytes.count, bytes[index] == 0x02 else { return der }
        index += 1; let sLength = Int(bytes[index]); index += 1
        let s = Array(bytes[index..<min(index + sLength, bytes.count)])
        func fixed(_ value: [UInt8]) -> [UInt8] {
            let stripped = Array(value.drop(while: { $0 == 0 }))
            return Array(repeating: 0, count: max(0, 32 - stripped.count)) + stripped.suffix(32)
        }
        return Data(fixed(r) + fixed(s))
    }
}
