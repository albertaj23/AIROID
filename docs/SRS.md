# NEXUS
## Universal Local Device Management Platform

**Document:** Software Requirements Specification (SRS) + Work Breakdown Structure (WBS)  
**Version:** 1.0  
**Status:** Initial engineering baseline  
**Deployment target:** macOS local server  
**Clients:** Web application and native Android application  
**Architecture:** Local-first, modular monolith, API-driven  
**Future extensions:** ESP32, Raspberry Pi, Bluetooth, MQTT and cloud services

> This file is the original SRS supplied by the project owner, kept verbatim.
> Clarifications and decisions that refine it live in `docs/decisions/` (ADRs) and
> `docs/EXECUTION_PLAN.md`. Where an ADR refines a requirement, the ADR wins.

---

# PART I — SOFTWARE REQUIREMENTS SPECIFICATION

## 1. Introduction

### 1.1 Purpose

Nexus is a local-first, cross-platform device management platform designed to provide a unified interface for discovering, registering, monitoring and controlling electronic devices.

The platform will initially operate within a local network, with a macOS computer acting as the central server.

Users will interact with the system through:
- A browser-based desktop dashboard.
- A native Android application developed in Java.

The system will abstract device-specific communication protocols behind a unified device management interface.

### 1.2 Problem Statement

Modern electronic devices frequently require separate applications and interfaces for their operation.

Examples include:
- Bluetooth audio devices.
- Smart home appliances.
- Wireless speakers.
- IoT sensors.
- Microcontroller-based devices.

Nexus aims to eliminate this fragmentation by providing a common control platform.

### 1.3 Project Objectives

1. Develop a centralized local device management server.
2. Provide a unified interface for multiple device categories.
3. Support real-time communication between clients and the server.
4. Implement a protocol-independent device abstraction layer.
5. Support local network operation without internet connectivity.
6. Provide extensibility for future hardware integrations.
7. Establish a foundation for optional cloud-based remote access.

### 1.4 Target Users

- Individual users managing personal electronic devices.
- Users managing smart home environments.
- Developers integrating IoT hardware.
- Administrators managing multiple registered devices.

---

## 2. Project Scope

### 2.1 Initial Scope — MVP

The initial implementation MUST support:

- Local server execution on macOS.
- Browser-based device management.
- Native Android application.
- Device registration and management.
- Simulated IoT devices.
- Device capability abstraction.
- Command execution.
- Real-time device status updates.
- Local network connectivity.
- Authentication.
- Event logging.
- Basic device grouping.

### 2.2 Future Scope

The following features are explicitly deferred:

- ESP32 hardware integration.
- Raspberry Pi deployment.
- Physical sensor integration.
- Bluetooth device control.
- AirPods-specific functionality.
- Cloud-hosted infrastructure.
- Remote access over the public internet.
- Third-party smart home ecosystem integrations.
- Advanced automation and scheduling.

These features must be accommodated by the architecture but must not block MVP development.

### 2.3 Out of Scope

The initial release will not:
- Replace manufacturer-specific firmware.
- Modify proprietary device firmware.
- Guarantee compatibility with arbitrary Bluetooth devices.
- Require internet access for local operation.
- Depend on a third-party cloud service.

---

## 3. System Architecture

### 3.1 Architectural Style

The system shall use a modular monolithic architecture.

The backend will run as one application process, with clearly separated internal modules.

Microservices are intentionally avoided during the initial implementation.

### 3.2 Deployment Architecture

The MacBook acts as the local server.

Responsibilities:
- Run the application backend.
- Host the integrated web server.
- Maintain the device registry.
- Execute device commands.
- Manage real-time events.
- Store persistent application data.
- Coordinate communication with device adapters.

Android and web clients connect to this server through the local network.

### 3.3 Backend Modules

| Module | Responsibility |
|---|---|
| Authentication | User authentication and session management |
| Device Registry | Device metadata and registration |
| Discovery | Network device discovery |
| Device Manager | Device lifecycle and state management |
| Command Manager | Command validation and execution |
| Protocol Manager | Device-specific protocol adapters |
| Event Manager | Real-time event propagation |
| Automation Engine | Future rule-based automation |
| Network Manager | Server connectivity and network status |
| Persistence | Database operations |

### 3.4 Device Abstraction

Every registered device must expose a standardized representation.

Example:

```json
{
  "id": "device-001",
  "name": "Bedroom Light",
  "type": "light",
  "status": "online",
  "connection": "simulated",
  "capabilities": [
    {
      "name": "power",
      "type": "boolean",
      "writable": true
    },
    {
      "name": "brightness",
      "type": "integer",
      "min": 0,
      "max": 100,
      "writable": true
    }
  ]
}
```

Device-specific implementations must be isolated behind adapters.

The application frontend must never directly communicate using MQTT, Bluetooth, GPIO or other device-specific protocols.

### 3.5 Device Adapter Interface

The backend shall define a common adapter contract.

Conceptual interface:

```typescript
interface DeviceAdapter {
    connect(): Promise<void>;

    disconnect(): Promise<void>;

    getState(deviceId: string): Promise<DeviceState>;

    executeCommand(
        deviceId: string,
        command: DeviceCommand
    ): Promise<CommandResult>;

    getCapabilities(deviceId: string): Promise<Capability[]>;
}
```

An initial simulated adapter must implement this interface.

Future MQTT, Bluetooth and HTTP adapters must follow the same contract.

---

## 4. Functional Requirements

Requirements are assigned unique identifiers for traceability and agentic implementation.

### 4.1 Authentication

**FR-AUTH-01:** The system shall support user authentication.

**FR-AUTH-02:** Authenticated users shall be authorized to access device management functionality.

**FR-AUTH-03:** The backend shall validate authentication for protected API endpoints.

**FR-AUTH-04:** The system shall support secure session termination.

### 4.2 Device Registration

**FR-DEV-01:** Users shall be able to register devices manually.

**FR-DEV-02:** Every device shall have a unique identifier.

**FR-DEV-03:** Every device shall have a name, category, connection type and capabilities.

**FR-DEV-04:** Users shall be able to edit device metadata.

**FR-DEV-05:** Users shall be able to remove registered devices.

**FR-DEV-06:** The system shall maintain device connection status.

**FR-DEV-07:** The system shall support device grouping.

### 4.3 Device Discovery

**FR-DISC-01:** The system shall provide a discovery framework.

**FR-DISC-02:** The initial implementation shall support discovery of simulated devices.

**FR-DISC-03:** The architecture shall accommodate mDNS/Bonjour-based discovery.

**FR-DISC-04:** The architecture shall accommodate future SSDP and MQTT-based discovery.

**FR-DISC-05:** Discovered devices shall require registration or explicit approval before becoming manageable.

### 4.4 Device Control

**FR-CMD-01:** Users shall be able to execute commands against registered devices.

**FR-CMD-02:** Commands shall be validated against device capabilities.

**FR-CMD-03:** Unsupported commands shall be rejected.

**FR-CMD-04:** The server shall return a command execution result.

**FR-CMD-05:** The system shall maintain command execution status.

**FR-CMD-06:** Device state shall be synchronized following successful command execution.

**FR-CMD-07:** Failed commands shall return meaningful error information.

### 4.5 Real-Time Communication

**FR-RT-01:** Clients shall receive real-time device state updates.

**FR-RT-02:** The server shall broadcast relevant device events to connected clients.

**FR-RT-03:** The system shall support client reconnection.

**FR-RT-04:** Clients shall retrieve current device state after reconnection.

**FR-RT-05:** Duplicate or stale events shall not incorrectly overwrite newer device state.

### 4.6 Device Simulator

**FR-SIM-01:** The system shall include simulated IoT devices.

**FR-SIM-02:** Simulated devices shall support configurable capabilities.

**FR-SIM-03:** Simulated devices shall respond to commands.

**FR-SIM-04:** Simulated devices shall generate state updates.

**FR-SIM-05:** Simulated devices shall support online and offline states.

**FR-SIM-06:** Simulation shall not require physical hardware.

### 4.7 User Interface

**FR-UI-01:** The web application shall provide a device dashboard.

**FR-UI-02:** The Android application shall provide equivalent core device management functionality.

**FR-UI-03:** Users shall be able to view registered devices.

**FR-UI-04:** Users shall be able to view device capabilities and status.

**FR-UI-05:** Users shall be able to execute supported device commands.

**FR-UI-06:** Both clients shall display synchronized device state.

**FR-UI-07:** The interface shall communicate server connectivity status.

### 4.8 Event Logging

**FR-LOG-01:** The backend shall record device registration events.

**FR-LOG-02:** The backend shall record command execution events.

**FR-LOG-03:** The backend shall record relevant connection failures.

**FR-LOG-04:** Users shall be able to inspect recent device events.

---

## 5. Non-Functional Requirements

### 5.1 Performance

**NFR-PERF-01:** Local API requests should complete within 500 ms under normal development conditions.

**NFR-PERF-02:** Device status updates should normally propagate to connected clients within one second on a stable local network.

**NFR-PERF-03:** The backend should support multiple simultaneously connected clients.

These are initial engineering targets, not guaranteed performance characteristics.

### 5.2 Reliability

**NFR-REL-01:** The application shall operate without internet connectivity.

**NFR-REL-02:** The server shall recover gracefully from client disconnections.

**NFR-REL-03:** Persistent device metadata shall survive server restarts.

**NFR-REL-04:** The application shall distinguish between desired device state and confirmed device state where applicable.

### 5.3 Security

**NFR-SEC-01:** Protected endpoints shall require authentication.

**NFR-SEC-02:** Passwords shall never be stored in plaintext.

**NFR-SEC-03:** API input shall be validated.

**NFR-SEC-04:** Device commands shall be authorized.

**NFR-SEC-05:** The local server shall not expose unrestricted administrative functionality to unauthenticated clients.

**NFR-SEC-06:** Secrets shall not be committed to version control.

**NFR-SEC-07:** Network access shall be configurable, with local-only access as the default.

### 5.4 Maintainability

**NFR-MAINT-01:** Backend modules shall have clearly defined responsibilities.

**NFR-MAINT-02:** Device-specific logic shall remain isolated.

**NFR-MAINT-03:** API contracts shall be documented.

**NFR-MAINT-04:** All major modules shall have automated tests.

**NFR-MAINT-05:** The project shall support independent development of web, Android and backend components.

### 5.5 Portability

**NFR-PORT-01:** The backend shall initially target macOS.

**NFR-PORT-02:** Hardware adapters shall be replaceable without changing client applications.

**NFR-PORT-03:** The application architecture shall support future migration to Linux-based Raspberry Pi deployment.

**NFR-PORT-04:** The Android application shall use standard Android SDK APIs.

---

## 6. Communication and API Specification

### 6.1 Communication Model

The backend shall expose:

- HTTP REST API for request-response operations.
- WebSocket for real-time updates.
- Internal adapter interfaces for device communication.

The frontend shall communicate exclusively through documented application APIs.

### 6.2 Initial API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/auth/login | Authenticate user |
| POST | /api/v1/auth/logout | Terminate session |
| GET | /api/v1/devices | List devices |
| POST | /api/v1/devices | Register device |
| GET | /api/v1/devices/:id | Retrieve device |
| PATCH | /api/v1/devices/:id | Update metadata |
| DELETE | /api/v1/devices/:id | Remove device |
| GET | /api/v1/devices/:id/state | Retrieve state |
| POST | /api/v1/devices/:id/commands | Execute command |
| GET | /api/v1/events | Retrieve recent events |
| GET | /api/v1/health | Server health |

### 6.3 WebSocket Events

| Event | Direction | Purpose |
|---|---|---|
| device:updated | Server → Client | Device state changed |
| device:status | Server → Client | Connection status changed |
| command:result | Server → Client | Command completed |
| server:status | Server → Client | Server status |
| client:subscribe | Client → Server | Subscribe to updates |

All events shall include appropriate identifiers and timestamps.

### 6.4 Integrated Web Server

The backend shall serve the production-built React application.

Example:

```text
http://localhost:3000
```

The same server shall expose:

```text
/api/v1/*
```

and the WebSocket endpoint.

The development workflow may use Vite's development server, but the production-style local deployment must use the integrated backend server.

---

## 7. Database Requirements

Initial database: SQLite.

### 7.1 Core Tables

**users**
- id
- username
- password_hash
- created_at

**devices**
- id
- name
- type
- adapter_type
- connection_status
- metadata
- created_at
- updated_at

**device_capabilities**
- id
- device_id
- capability_name
- capability_type
- configuration

**device_states**
- id
- device_id
- state
- version
- updated_at

**device_events**
- id
- device_id
- event_type
- payload
- timestamp

**commands**
- id
- device_id
- command_type
- payload
- execution_status
- created_at
- completed_at

**device_groups**
- id
- name
- description

**device_group_members**
- group_id
- device_id

Database migrations shall be version-controlled.

---

## 8. Network Requirements

### 8.1 Initial Wi-Fi Deployment

The Mac and Android phone shall connect to the same Wi-Fi network.

The backend shall bind to an appropriate LAN interface when LAN access is enabled.

The user shall be able to connect using the Mac's local IP address and configured port.

### 8.2 Mobile Hotspot Testing

The system shall be tested using a mobile hotspot.

The implementation shall account for:

- Dynamic server IP addresses.
- Network disconnections.
- Android Wi-Fi changes.
- macOS firewall restrictions.
- Hotspot client isolation.
- Reconnection after network changes.

The Android application should allow manual server address configuration.

### 8.3 Local Server Discovery

The system should eventually support mDNS/Bonjour discovery.

Manual server address entry must remain available as a fallback.

### 8.4 Internet Independence

Core device management must not depend on external DNS, public APIs or cloud authentication.

---

## 9. Future Cloud Architecture

Cloud integration is a separate development phase.

The initial architecture shall keep the application server independent of cloud infrastructure.

Future cloud functionality may include:

- User account synchronization.
- Remote access.
- Secure cloud relay.
- Multiple local hubs.
- Device synchronization.
- Remote notifications.

The preferred model is a local hub that maintains control over local devices while an optional cloud service provides authenticated remote connectivity.

Cloud access must not require publicly exposing the local backend or opening unrestricted inbound router ports.

---

## 10. MVP Acceptance Criteria

The MVP shall be considered complete when:

1. The backend starts successfully on macOS.
2. The React dashboard is served by the integrated backend.
3. The Android Java application connects to the Mac server.
4. Authentication works across both clients.
5. Users can register and remove simulated devices.
6. Users can control simulated devices.
7. Device states synchronize between web and Android.
8. Real-time updates work through WebSockets.
9. Device information persists after server restart.
10. The system operates without internet access.
11. The application works over a common Wi-Fi network.
12. The application works over a compatible mobile hotspot.
13. Client reconnection is handled correctly.
14. Automated tests pass.
15. No physical IoT hardware is required for the MVP.

---

# PART II — WORK BREAKDOWN STRUCTURE

## 11. Project Execution Strategy

The project shall be implemented incrementally.

Each phase must produce a testable deliverable.

The development process shall follow:

1. Requirements validation.
2. Architecture and interface definition.
3. Backend foundation.
4. Web application.
5. Android application.
6. Integration.
7. Network validation.
8. MVP stabilization.

No agent should implement a feature without understanding its dependencies and interface contracts.

## 12. WBS Hierarchy

### WBS 1.0 — Project Foundation

**1.1 Requirements**
- 1.1.1 Finalize MVP requirements.
- 1.1.2 Define system boundaries.
- 1.1.3 Define functional requirements.
- 1.1.4 Define non-functional requirements.

**1.2 Architecture**
- 1.2.1 Create system architecture diagram.
- 1.2.2 Define backend module boundaries.
- 1.2.3 Define API contracts.
- 1.2.4 Define device abstraction interface.
- 1.2.5 Define database schema.
- 1.2.6 Define WebSocket event contracts.

**1.3 Repository**
- 1.3.1 Initialize Git repository.
- 1.3.2 Establish directory structure.
- 1.3.3 Configure environment variables.
- 1.3.4 Configure linting and formatting.
- 1.3.5 Configure automated testing.

**Deliverable:** Architecture baseline and initialized repository.

### WBS 2.0 — Backend Development

**2.1 Server Foundation**
- 2.1.1 Initialize Node.js TypeScript application.
- 2.1.2 Configure Fastify.
- 2.1.3 Configure integrated static file hosting.
- 2.1.4 Configure API versioning.
- 2.1.5 Implement health endpoint.

**2.2 Persistence**
- 2.2.1 Configure SQLite.
- 2.2.2 Configure Drizzle ORM.
- 2.2.3 Implement database migrations.
- 2.2.4 Implement repository interfaces.
- 2.2.5 Implement persistence tests.

**2.3 Authentication**
- 2.3.1 Implement user registration/bootstrap.
- 2.3.2 Implement password hashing.
- 2.3.3 Implement login.
- 2.3.4 Implement session management.
- 2.3.5 Implement authorization middleware.

**2.4 Device Management**
- 2.4.1 Define device data models.
- 2.4.2 Implement device registry.
- 2.4.3 Implement device registration.
- 2.4.4 Implement device metadata updates.
- 2.4.5 Implement device deletion.
- 2.4.6 Implement device grouping.

**2.5 Device Abstraction**
- 2.5.1 Define adapter contract.
- 2.5.2 Define capability model.
- 2.5.3 Implement simulated adapter.
- 2.5.4 Implement adapter lifecycle management.
- 2.5.5 Implement command validation.

**2.6 Command Management**
- 2.6.1 Implement command dispatch.
- 2.6.2 Implement command execution tracking.
- 2.6.3 Implement command result handling.
- 2.6.4 Implement failure handling.
- 2.6.5 Implement state synchronization.

**2.7 Real-Time Infrastructure**
- 2.7.1 Configure WebSocket support.
- 2.7.2 Implement authenticated connections.
- 2.7.3 Implement device subscriptions.
- 2.7.4 Implement event broadcasting.
- 2.7.5 Implement reconnection handling.

**2.8 Logging**
- 2.8.1 Implement event persistence.
- 2.8.2 Implement command history.
- 2.8.3 Implement event retrieval API.

**Deliverable:** Functional local backend with simulated devices.

### WBS 3.0 — Web Application

**3.1 Frontend Foundation**
- 3.1.1 Initialize React and TypeScript.
- 3.1.2 Configure routing.
- 3.1.3 Configure API client.
- 3.1.4 Configure WebSocket client.
- 3.1.5 Establish component structure.

**3.2 Authentication Interface**
- 3.2.1 Login screen.
- 3.2.2 Session handling.
- 3.2.3 Protected routes.

**3.3 Dashboard**
- 3.3.1 Device overview.
- 3.3.2 Device cards.
- 3.3.3 Device categories.
- 3.3.4 Connection indicators.
- 3.3.5 Server connectivity indicator.

**3.4 Device Management**
- 3.4.1 Add device interface.
- 3.4.2 Edit device interface.
- 3.4.3 Remove device interface.
- 3.4.4 Device details.
- 3.4.5 Device grouping.

**3.5 Device Control**
- 3.5.1 Capability-driven controls.
- 3.5.2 Command execution.
- 3.5.3 Command result display.
- 3.5.4 Real-time state synchronization.

**3.6 Event Management**
- 3.6.1 Event history.
- 3.6.2 Command history.
- 3.6.3 Error notifications.

**Deliverable:** Fully functional browser-based control dashboard.

### WBS 4.0 — Android Application

**4.1 Android Foundation**
- 4.1.1 Initialize native Android project.
- 4.1.2 Configure Java development.
- 4.1.3 Configure Gradle.
- 4.1.4 Configure minimum SDK.
- 4.1.5 Establish application architecture.

**4.2 Networking**
- 4.2.1 Configure Retrofit.
- 4.2.2 Configure OkHttp.
- 4.2.3 Implement API interfaces.
- 4.2.4 Implement WebSocket connectivity.
- 4.2.5 Implement connection management.

**4.3 Authentication**
- 4.3.1 Implement login interface.
- 4.3.2 Implement session persistence.
- 4.3.3 Implement logout.

**4.4 Device Management**
- 4.4.1 Device dashboard.
- 4.4.2 Device registration.
- 4.4.3 Device details.
- 4.4.4 Device grouping.

**4.5 Device Control**
- 4.5.1 Capability-driven controls.
- 4.5.2 Command execution.
- 4.5.3 Real-time state updates.
- 4.5.4 Connection failure handling.

**4.6 Network Configuration**
- 4.6.1 Manual server IP configuration.
- 4.6.2 Server connectivity verification.
- 4.6.3 Reconnection handling.
- 4.6.4 Network change detection.

**Deliverable:** Native Java Android application connected to the local hub.

### WBS 5.0 — Integration

**5.1 Backend and Web**
- 5.1.1 Integrate API endpoints.
- 5.1.2 Integrate authentication.
- 5.1.3 Integrate WebSocket events.
- 5.1.4 Validate synchronized state.

**5.2 Backend and Android**
- 5.2.1 Integrate authentication.
- 5.2.2 Integrate device APIs.
- 5.2.3 Integrate command execution.
- 5.2.4 Integrate WebSocket events.

**5.3 Cross-Client Validation**
- 5.3.1 Execute command from Android.
- 5.3.2 Verify web dashboard updates.
- 5.3.3 Execute command from web.
- 5.3.4 Verify Android updates.
- 5.3.5 Verify server restart recovery.

**Deliverable:** Integrated cross-platform application.

### WBS 6.0 — Network Testing

**6.1 Local Wi-Fi**
- 6.1.1 Configure LAN server binding.
- 6.1.2 Test Android connectivity.
- 6.1.3 Test browser connectivity.
- 6.1.4 Test simultaneous clients.
- 6.1.5 Test disconnection and reconnection.

**6.2 Mobile Hotspot**
- 6.2.1 Configure Mac hotspot connectivity.
- 6.2.2 Configure Android hotspot connectivity.
- 6.2.3 Test dynamic IP handling.
- 6.2.4 Test server discovery.
- 6.2.5 Test client isolation scenarios.

**6.3 Security Validation**
- 6.3.1 Validate authentication.
- 6.3.2 Validate unauthorized requests.
- 6.3.3 Validate input handling.
- 6.3.4 Validate network exposure.

**Deliverable:** Network validation report.

### WBS 7.0 — Documentation and Release

**7.1 Technical Documentation**
- 7.1.1 Architecture documentation.
- 7.1.2 API documentation.
- 7.1.3 Database documentation.
- 7.1.4 Device adapter documentation.

**7.2 Operational Documentation**
- 7.2.1 Mac server setup guide.
- 7.2.2 Web application setup guide.
- 7.2.3 Android setup guide.
- 7.2.4 Troubleshooting guide.

**7.3 Release**
- 7.3.1 Final regression testing.
- 7.3.2 Fix critical defects.
- 7.3.3 Prepare release build.
- 7.3.4 Tag MVP release.

**Deliverable:** Nexus MVP release.

---

## 13. Dependency Structure

The following sequence defines the critical development dependencies.

```text
Requirements and Architecture
           |
           v
     Backend Foundation
           |
     +-----+------+
     |            |
     v            v
 Device Layer   API Contracts
     |            |
     +------+-----+
            |
      Web Application
            |
     Android Application
            |
       Integration
            |
      Network Testing
            |
       MVP Release
```

Important: Web and Android development may proceed in parallel once API contracts and data models are stable.

---

# PART III — AGENTIC CODING EXECUTION PLAN

## 14. Agent Orchestration Strategy

The project shall use a coordinator-based development workflow.

One primary coding agent acts as the technical lead and delegates isolated work packages to specialized agents.

### 14.1 Agent Roles

| Agent | Responsibility |
|---|---|
| Architect Agent | Architecture, technical decisions and interface contracts |
| Backend Agent | API, persistence, authentication and device management |
| Web Agent | React dashboard and client-side integration |
| Android Agent | Native Java Android application |
| Testing Agent | Unit, integration and network testing |
| Documentation Agent | Technical documentation and implementation records |

Agents may be implemented using separate coding sessions or tools.

### 14.2 Coordinator Responsibilities

The coordinator must:

1. Read the SRS before implementation.
2. Maintain a project task ledger.
3. Assign bounded tasks to agents.
4. Establish interfaces before parallel development.
5. Review changes before merging.
6. Execute integration tests.
7. Maintain architectural consistency.
8. Prevent duplicate or conflicting implementations.

### 14.3 Task Definition Format

Every agent task must contain:

- Task identifier.
- Objective.
- Relevant requirements.
- Dependencies.
- Allowed files.
- Expected implementation.
- Acceptance criteria.
- Required tests.
- Explicit exclusions.

Example:

**Task ID:** BE-DEV-001

**Objective:** Implement the device registry.

**Requirements:** FR-DEV-01 through FR-DEV-07.

**Dependencies:** Database schema and device model.

**Expected implementation:**
- Device registration.
- Device retrieval.
- Device updates.
- Device deletion.
- Device grouping.

**Acceptance criteria:**
- Devices receive unique IDs.
- Invalid device metadata is rejected.
- Device data persists.
- All operations have automated tests.
- API responses follow the documented contract.

**Exclusions:**
- No frontend implementation.
- No MQTT implementation.
- No Bluetooth integration.

### 14.4 Parallel Development Rules

The following work may proceed concurrently:

- Web UI development and backend implementation after contracts are frozen.
- Android UI development and backend implementation after contracts are frozen.
- Documentation and testing infrastructure development.
- Independent unit tests for stable modules.

The following must not proceed independently without coordination:

- Changes to API contracts.
- Database schema changes.
- Device abstraction changes.
- Authentication model changes.
- Shared event definitions.

### 14.5 Git Workflow

Recommended branches:

```text
main
develop
feature/backend-foundation
feature/device-registry
feature/device-simulator
feature/web-dashboard
feature/android-app
feature/realtime-events
feature/network-testing
```

Each agent should work on an assigned branch or isolated worktree.

Merging requires:
- Successful compilation.
- Passing tests.
- Code review.
- No unauthorized architectural changes.

---

## 15. Mandatory Agent Instructions

These rules apply to every coding agent working on Nexus.

1. Read the SRS and relevant architecture documentation before coding.
2. Do not independently redesign the architecture.
3. Do not introduce microservices without approval.
4. Do not introduce cloud dependencies into the MVP.
5. Do not implement physical hardware integrations during the initial phases.
6. Do not duplicate business logic across Android and web.
7. Do not allow frontend applications to communicate directly with device protocols.
8. Do not bypass the device abstraction layer.
9. Do not modify shared API contracts without approval.
10. Write automated tests for implemented functionality.
11. Document assumptions and unresolved technical decisions.
12. Do not report a feature as complete without testing it.
13. Prefer small, reviewable changes.
14. Preserve backward compatibility with established interfaces.
15. Never commit credentials, private keys or authentication secrets.

---

## 16. Definition of Done

A task is complete only when:

- Implementation satisfies the assigned requirements.
- Tests have been written and executed.
- Existing functionality remains operational.
- Interfaces match the documented contracts.
- Error handling is implemented.
- Documentation is updated where necessary.
- The implementation has been reviewed.

---

## 17. Suggested Project Directory Structure

```text
nexus/
|
├── backend/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── devices/
│   │   │   ├── commands/
│   │   │   ├── events/
│   │   │   ├── discovery/
│   │   │   └── automation/
│   │   │
│   │   ├── adapters/
│   │   │   ├── simulator/
│   │   │   ├── mqtt/
│   │   │   └── bluetooth/
│   │   │
│   │   ├── database/
│   │   ├── network/
│   │   ├── websocket/
│   │   ├── server/
│   │   └── index.ts
│   │
│   └── tests/
│
├── web/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── hooks/
│   │   ├── contexts/
│   │   └── types/
│   │
│   └── tests/
│
├── android/
│   └── app/
│       └── src/
│           ├── main/
│           │   ├── java/
│           │   └── res/
│           └── test/
│
├── docs/
│   ├── SRS.md
│   ├── WBS.md
│   ├── ARCHITECTURE.md
│   ├── API_SPECIFICATION.md
│   ├── DATABASE_SCHEMA.md
│   ├── AGENT_GUIDELINES.md
│   └── decisions/
│
├── scripts/
│
├── docker/
│
├── .env.example
├── .gitignore
└── README.md
```

The MQTT and Bluetooth directories represent future integration boundaries. They need not contain working implementations in the MVP.

---

# PART IV — PROJECT MILESTONES

## 18. Milestone Plan

| Milestone | Completion criteria |
|---|---|
| M1: Architecture | Requirements and contracts approved |
| M2: Backend | Local server and simulator operational |
| M3: Web | Browser dashboard operational |
| M4: Android | Native Java client operational |
| M5: Integration | Both clients synchronized |
| M6: Network | Wi-Fi and hotspot validation |
| M7: MVP | Stable integrated release |

The milestones are dependency-based rather than tied to fixed calendar dates. Actual durations should be estimated after task-level implementation planning.

## 19. Future Development Roadmap

After MVP:

**Release 1.1 — Physical IoT Integration**
- ESP32 integration.
- MQTT broker.
- Sensor data ingestion.
- Relay and actuator control.

**Release 1.2 — Hub Portability**
- Raspberry Pi deployment.
- Linux compatibility.
- Persistent background service.
- Local discovery improvements.

**Release 1.3 — Universal Device Management**
- Bluetooth adapter.
- macOS device agent.
- Audio device integration.
- Speaker control.

**Release 2.0 — Cloud Extension**
- Cloud account management.
- Remote hub access.
- Secure command relay.
- Multiple locations.
- Cross-network device management.

---

# 20. Final Engineering Principles

Nexus shall follow these principles throughout development:

1. Local-first operation.
2. Hardware-independent application architecture.
3. Protocol-independent device management.
4. API-driven client applications.
5. Centralized device state management.
6. Real-time event propagation.
7. Secure-by-default networking.
8. Modular and testable backend components.
9. Incremental implementation.
10. Cloud as an optional extension rather than a mandatory dependency.

**Final MVP objective:**

A user should be able to start the Nexus server on a Mac, connect an Android phone and a desktop browser over the same local network, register simulated devices, control them from either interface and observe synchronized real-time state changes — entirely without an internet connection or physical IoT hardware.

That is the baseline against which all future hardware and cloud integrations will be developed.
