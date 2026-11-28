# JICOPS Mesh Protocol v1

## Current status

**PROTOCOL CORE IMPLEMENTED AND TESTED. NATIVE BLE TRANSPORT NOT ENABLED.**

`src/lib/offline/mesh.ts` validates envelope identifiers, authentication fields, sequence numbers, creation/expiry times, message-specific TTL, hop limits, duplicate IDs, relay receipts, and priority. No personal data is advertised or transmitted because certificate provisioning and the physically tested Android/iOS GATT transport are still gated.

JICOPS Mesh is an application protocol over BLE advertising and GATT. It is not Bluetooth Mesh Profile interoperability.

## Discovery

Future native transports advertise only:

- JICOPS service UUID
- protocol version
- capability flags
- rotating non-identifying discovery token

Advertisements must not contain profile IDs, group IDs, coordinates, phone numbers, email addresses, emergency details, or stable device identifiers.

## Authentication and encryption

The transport rollout requires:

- P-256 device signing key in Android Keystore or iOS Keychain/Secure Enclave.
- P-256 ECDH provisioning key.
- Server-signed, short-lived device membership certificate.
- AES-256-GCM group epoch payload encryption.
- ECDSA P-256/SHA-256 source signature.
- Certificate expiry and server-side device revocation.
- Group key rotation after member/device removal.

These keys and certificates are intentionally not simulated in the current build.

## Envelope

The authenticated header contains:

- protocol version
- UUID message ID
- message type
- opaque group tag
- source certificate fingerprint
- monotonic source sequence
- creation/expiry timestamps
- key epoch
- maximum hop count
- AES-GCM nonce
- ciphertext hash

The source signature covers the canonical header and ciphertext. Relays never mutate the source envelope. A relay adds a separately signed receipt containing the message ID, reporting device fingerprint, observed hop, and timestamp.

## Limits

- Location, meetup, and revocation TTL: 15 minutes.
- SOS and emergency acknowledgement TTL: 24 hours.
- Ordinary maximum hops: 3.
- Emergency maximum hops: 6.
- Duplicate message IDs are not forwarded.
- Expired, future-dated, unauthenticated, over-hop, or malformed envelopes are rejected.

Priority:

1. Location revocation.
2. SOS and emergency acknowledgement.
3. Emergency meetup update.
4. Ordinary location.

## Delivery language

- `QUEUED`: durable local persistence only.
- `SENT TO NEARBY DEVICE`: one authenticated peer accepted the envelope.
- `RELAYED`: a valid relay receipt was received.
- `ACKNOWLEDGED`: the intended member/admin signed an application acknowledgement.
- `DELIVERY NOT CONFIRMED`: no valid acknowledgement before timeout/expiry.

No state means delivery to all group members.

## Revocation

Sharing OFF must stop collection, remove unsent self-location messages, and create a signed high-priority tombstone. Peers receiving the tombstone delete older source sequences and stop relaying them. A completely disconnected peer cannot receive immediate revocation, so the 15-minute location TTL bounds residual exposure.

## Required transport tests

Before enabling `VITE_ENABLE_MESH_BETA`:

1. Android-to-Android discovery and encrypted direct exchange.
2. Android central to iOS peripheral.
3. iOS central to Android peripheral.
4. Background/suspended-state behavior on both platforms.
5. Three-device store-and-forward relay.
6. Duplicate, replay, expiry, tamper, and wrong-group rejection.
7. Revocation purge.
8. Emergency priority and truthful acknowledgements.
9. Battery and thermal measurements.
