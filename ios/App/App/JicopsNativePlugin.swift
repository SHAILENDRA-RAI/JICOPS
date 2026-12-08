import Foundation
import Capacitor
import CoreLocation
import SQLite3
import CryptoKit
import Security

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private final class JicopsLocationStore {
    private var db: OpaquePointer?
    private let keyAccount = "jicops.location.queue.v1"

    init() {
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        if sqlite3_open(directory.appendingPathComponent("jicops-native.sqlite").path, &db) == SQLITE_OK {
            sqlite3_exec(db, """
                DROP TABLE IF EXISTS location_samples;
                CREATE TABLE IF NOT EXISTS location_samples_secure (
                  id TEXT PRIMARY KEY, encrypted_payload BLOB NOT NULL,
                  captured_at TEXT NOT NULL, sequence_no INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS location_samples_secure_sequence_idx ON location_samples_secure(sequence_no);
            """, nil, nil, nil)
        }
    }

    deinit { sqlite3_close(db) }

    func insert(_ location: CLLocation) -> [String: Any] {
        let id = UUID().uuidString.lowercased()
        let capturedAt = ISO8601DateFormatter().string(from: location.timestamp)
        let sequence = Int64(location.timestamp.timeIntervalSince1970 * 1000)
        let payload: [String: Any] = ["id": id, "latitude": location.coordinate.latitude, "longitude": location.coordinate.longitude, "accuracyM": location.horizontalAccuracy, "capturedAt": capturedAt, "sequence": sequence]
        guard let clear = try? JSONSerialization.data(withJSONObject: payload),
              let encrypted = try? AES.GCM.seal(clear, using: encryptionKey()).combined else { return [:] }
        var statement: OpaquePointer?
        sqlite3_prepare_v2(db, "INSERT OR IGNORE INTO location_samples_secure(id,encrypted_payload,captured_at,sequence_no) VALUES(?,?,?,?)", -1, &statement, nil)
        sqlite3_bind_text(statement, 1, id, -1, SQLITE_TRANSIENT)
        encrypted.withUnsafeBytes { bytes in
            sqlite3_bind_blob(statement, 2, bytes.baseAddress, Int32(encrypted.count), SQLITE_TRANSIENT)
        }
        sqlite3_bind_text(statement, 3, capturedAt, -1, SQLITE_TRANSIENT)
        sqlite3_bind_int64(statement, 4, sequence)
        sqlite3_step(statement)
        sqlite3_finalize(statement)
        purgeExpired()
        return payload
    }

    func drain(limit: Int) -> [[String: Any]] {
        var samples: [[String: Any]] = []
        var ids: [String] = []
        var statement: OpaquePointer?
        sqlite3_exec(db, "BEGIN IMMEDIATE", nil, nil, nil)
        sqlite3_prepare_v2(db, "SELECT id,encrypted_payload FROM location_samples_secure ORDER BY sequence_no LIMIT ?", -1, &statement, nil)
        sqlite3_bind_int(statement, 1, Int32(max(1, min(limit, 500))))
        while sqlite3_step(statement) == SQLITE_ROW {
            let id = String(cString: sqlite3_column_text(statement, 0))
            ids.append(id)
            let bytes = sqlite3_column_blob(statement, 1)
            let count = Int(sqlite3_column_bytes(statement, 1))
            let encrypted = Data(bytes: bytes!, count: count)
            if let box = try? AES.GCM.SealedBox(combined: encrypted),
               let clear = try? AES.GCM.open(box, using: encryptionKey()),
               let payload = try? JSONSerialization.jsonObject(with: clear) as? [String: Any] {
                samples.append(payload)
            }
        }
        sqlite3_finalize(statement)
        ids.forEach { id in
            var deleteStatement: OpaquePointer?
            sqlite3_prepare_v2(db, "DELETE FROM location_samples_secure WHERE id=?", -1, &deleteStatement, nil)
            sqlite3_bind_text(deleteStatement, 1, id, -1, SQLITE_TRANSIENT)
            sqlite3_step(deleteStatement)
            sqlite3_finalize(deleteStatement)
        }
        sqlite3_exec(db, "COMMIT", nil, nil, nil)
        return samples
    }

    func count() -> Int {
        var statement: OpaquePointer?
        sqlite3_prepare_v2(db, "SELECT count(*) FROM location_samples_secure", -1, &statement, nil)
        defer { sqlite3_finalize(statement) }
        return sqlite3_step(statement) == SQLITE_ROW ? Int(sqlite3_column_int(statement, 0)) : 0
    }

    func revoke() {
        sqlite3_exec(db, "DELETE FROM location_samples_secure", nil, nil, nil)
        SecItemDelete([kSecClass: kSecClassGenericPassword, kSecAttrService: "in.jicops.app", kSecAttrAccount: keyAccount] as CFDictionary)
    }

    private func purgeExpired() {
        let cutoff = Int64(Date().addingTimeInterval(-86_400).timeIntervalSince1970 * 1000)
        sqlite3_exec(db, "DELETE FROM location_samples_secure WHERE sequence_no < \(cutoff)", nil, nil, nil)
    }

    private func encryptionKey() -> SymmetricKey {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "in.jicops.app",
            kSecAttrAccount as String: keyAccount,
            kSecReturnData as String: true
        ]
        var result: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data {
            return SymmetricKey(data: data)
        }
        let data = Data((0..<32).map { _ in UInt8.random(in: 0...255) })
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "in.jicops.app",
            kSecAttrAccount as String: keyAccount,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data
        ]
        SecItemAdd(add as CFDictionary, nil)
        return SymmetricKey(data: data)
    }
}

private final class JicopsLocationManager: NSObject, CLLocationManagerDelegate {
    let manager = CLLocationManager()
    let store = JicopsLocationStore()
    var onSample: (() -> Void)?
    var onState: ((String) -> Void)?
    var onAuthorization: ((CLAuthorizationStatus) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = true
        manager.allowsBackgroundLocationUpdates = true
        manager.showsBackgroundLocationIndicator = true
    }

    func start(profile: String) {
        switch profile {
        case "battery":
            manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
            manager.distanceFilter = 100
        case "active":
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 10
        default:
            manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
            manager.distanceFilter = 20
        }
        UserDefaults.standard.set(true, forKey: "jicops.tracking.consent")
        UserDefaults.standard.set(false, forKey: "jicops.tracking.paused")
        UserDefaults.standard.set(profile, forKey: "jicops.tracking.profile")
        manager.startUpdatingLocation()
        onState?("running")
    }

    func pause() {
        manager.stopUpdatingLocation()
        UserDefaults.standard.set(true, forKey: "jicops.tracking.paused")
        onState?("paused")
    }

    func stop(revoke: Bool) {
        manager.stopUpdatingLocation()
        UserDefaults.standard.set(false, forKey: "jicops.tracking.consent")
        UserDefaults.standard.set(false, forKey: "jicops.tracking.paused")
        if revoke { store.revoke() }
        onState?("stopped")
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard UserDefaults.standard.bool(forKey: "jicops.tracking.consent"),
              let location = locations.last,
              location.horizontalAccuracy >= 0 else { return }
        _ = store.insert(location)
        onSample?()
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        onAuthorization?(manager.authorizationStatus)
    }
}

@objc(JicopsNativePlugin)
public final class JicopsNativePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JicopsNativePlugin"
    public let jsName = "JicopsNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTrackingStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestTrackingPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "startTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pauseTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resumeTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "drainLocationSamples", returnType: CAPPluginReturnPromise)
    ]

    private let location = JicopsLocationManager()
    private var permissionCall: CAPPluginCall?

    public override func load() {
        location.onSample = { [weak self] in self?.notifyListeners("locationSample", data: [:]) }
        location.onState = { [weak self] state in self?.notifyListeners("trackingStateChanged", data: ["state": state]) }
        location.onAuthorization = { [weak self] status in self?.resolvePermission(status) }
    }

    @objc func getCapabilities(_ call: CAPPluginCall) {
        call.resolve(["backgroundLocation": true, "bluetoothMesh": false, "platform": "ios", "limitation": "iOS controls background scheduling; BLE mesh has not passed physical-device testing."])
    }

    @objc func getTrackingStatus(_ call: CAPPluginCall) {
        let consent = UserDefaults.standard.bool(forKey: "jicops.tracking.consent")
        let paused = UserDefaults.standard.bool(forKey: "jicops.tracking.paused")
        call.resolve(["state": !consent ? "stopped" : paused ? "paused" : "running", "profile": UserDefaults.standard.string(forKey: "jicops.tracking.profile") ?? "balanced", "queuedSamples": location.store.count()])
    }

    @objc func requestTrackingPermissions(_ call: CAPPluginCall) {
        permissionCall = call
        if call.getBool("background") ?? false {
            location.manager.requestAlwaysAuthorization()
        } else {
            location.manager.requestWhenInUseAuthorization()
        }
        resolvePermission(location.manager.authorizationStatus)
    }

    private func resolvePermission(_ status: CLAuthorizationStatus) {
        guard let call = permissionCall, status != .notDetermined else { return }
        permissionCall = nil
        call.resolve(["foreground": status == .authorizedWhenInUse || status == .authorizedAlways, "background": status == .authorizedAlways])
    }

    @objc func startTracking(_ call: CAPPluginCall) {
        guard location.manager.authorizationStatus == .authorizedAlways else {
            call.reject("Always location permission is required for background tracking.")
            return
        }
        location.start(profile: call.getString("profile") ?? "balanced")
        call.resolve(["state": "running"])
    }

    @objc func pauseTracking(_ call: CAPPluginCall) { location.pause(); call.resolve(["state": "paused"]) }
    @objc func resumeTracking(_ call: CAPPluginCall) { location.start(profile: UserDefaults.standard.string(forKey: "jicops.tracking.profile") ?? "balanced"); call.resolve(["state": "running"]) }
    @objc func stopTracking(_ call: CAPPluginCall) { location.stop(revoke: call.getBool("revoke") ?? false); call.resolve(["state": "stopped"]) }
    @objc func drainLocationSamples(_ call: CAPPluginCall) { call.resolve(["samples": location.store.drain(limit: call.getInt("limit") ?? 250)]) }
}

final class JicopsBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(JicopsNativePlugin())
        bridge?.registerPluginInstance(JicopsMeshPlugin())
    }
}
