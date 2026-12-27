import Foundation
import XCUIAutomation
import XCTest

/// Drives only the ordinary UI of the previously verified, installed preview.
/// The target has no app dependency or alternative application build product.
@MainActor
final class StandalonePreviewTests: XCTestCase {
    private let bundleIdentifier = "in.sghomes.businessos.v3development"
    private let draftA = "LocalIOSPreviewA123"
    private let draftB = "LocalIOSPreviewB123"
    private var workspace = "A"
    private lazy var app = XCUIApplication(bundleIdentifier: bundleIdentifier)
    private enum AcceptanceFailure: Error { case prerequisite }

    private func require(_ condition: Bool, _ message: String, file: StaticString = #filePath, line: UInt = #line) throws {
        guard condition else {
            XCTFail(message, file: file, line: line)
            throw AcceptanceFailure.prerequisite
        }
    }

    private func stage(_ name: String) {
        print("BUSINESS_OS_IOS_STAGE=\(name)")
    }

    private func element(_ labels: [String], type: XCUIElement.ElementType = .any) -> XCUIElement {
        app.descendants(matching: type).matching(
            NSPredicate(format: "label IN %@ OR identifier IN %@", argumentArray: [labels, labels])
        ).firstMatch
    }

    @discardableResult
    private func wait(_ labels: [String], timeout: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) throws -> XCUIElement {
        let result = element(labels)
        try require(result.waitForExistence(timeout: timeout), "Expected synthetic preview control is missing", file: file, line: line)
        return result
    }

    private func contentScroll() throws -> XCUIElement {
        // Fabric can expose a scrollable surface by its wrapper identifier
        // without nesting an XCUI scrollView under the content view.
        let scrollIDs = ["workspace-screen-scroll", "workspace-register-scroll"]
        let scroll = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier IN %@", argumentArray: [scrollIDs]))
            .allElementsBoundByIndex.first(where: { $0.isHittable })
        guard let scroll else {
            XCTFail("The preview content scroll container is missing or unreachable")
            throw AcceptanceFailure.prerequisite
        }
        return scroll
    }

    @discardableResult
    private func seek(_ labels: [String]) throws -> XCUIElement {
        for _ in 0..<12 {
            let candidate = element(labels)
            if candidate.exists && candidate.isHittable { return candidate }
            let scroll = try contentScroll()
            scroll.swipeUp()
        }
        XCTFail("Expected synthetic preview control was not reachable")
        throw AcceptanceFailure.prerequisite
    }

    private func tap(_ labels: [String]) throws {
        let control = try seek(labels)
        control.tap()
    }

    // Fixed synthetic observations only; this runs after the route verdict is false.
    private func navigationFailure(_ path: String, navigation: XCUIElement, link: XCUIElement) {
        stage("diag-nav-failure")
        let global = app.descendants(matching: .any)
            .matching(identifier: "workspace-nav:" + path).firstMatch
        let scopedExists = link.exists
        let globalExists = global.exists
        let content = app.descendants(matching: .any)
            .matching(identifier: "workspace-content").firstMatch
        let readyContent = content.descendants(matching: .any).matching(
            NSPredicate(format: "label IN %@", argumentArray: [[
                "Your business, in focus", "Leads", "Prepare quotation",
                "Construction BOQ", "Sync & settings",
            ]])
        ).firstMatch.exists
        let flags: [(String, Bool)] = [
            ("diag-nav-hittable", navigation.isHittable),
            ("diag-link-scoped", scopedExists),
            ("diag-link-scoped-hit", scopedExists && link.isHittable),
            ("diag-link-global", globalExists),
            ("diag-link-global-hit", globalExists && global.isHittable),
            ("diag-ready-content", readyContent),
            ("diag-storage-error", element(["Protected local storage is unavailable."]).exists),
            ("diag-storage-loading", element(["Opening protected local storage…"]).exists),
        ]
        for (label, observed) in flags {
            stage(label + (observed ? "-yes" : "-no"))
        }
        let storageStages = [
            "key-storage", "workspace-identity", "key-read", "key-file-inspection",
            "key-generation", "key-persistence", "database-open", "cipher-check",
            "key-application", "key-validation", "schema", "store",
        ]
        for candidate in storageStages {
            let notice = "The workspace could not be opened. Your saved drafts have not been replaced. Storage stage: " + candidate + "."
            if element([notice]).exists {
                stage("diag-storage-" + candidate)
                return
            }
        }
        stage("diag-storage-stage-unknown")
    }

    // Comparative observations after the destination verdict is frozen false.
    // A global title can also match navigation text; it never proves arrival.
    private func destinationFailure(
        _ path: String, title: String, navigation: XCUIElement,
        link: XCUIElement, keyboardWasVisible: Bool
    ) {
        stage("diag-destination-failure")
        let containers = app.descendants(matching: .any)
            .matching(identifier: "workspace-content")
        let content = containers.firstMatch
        let count = containers.count
        stage(count == 0 ? "diag-content-count-0" : count == 1 ? "diag-content-count-1" : "diag-content-count-multiple")
        let globalHeading = app.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", title)
        ).firstMatch
        let globalExists = globalHeading.exists
        let scopedHeading = content.descendants(matching: .any).matching(
            NSPredicate(format: "label == %@", title)
        ).firstMatch
        let flags: [(String, Bool)] = [
            ("diag-content-hittable", content.exists && content.isHittable),
            ("diag-link-selected", link.exists && link.isSelected),
            ("diag-route-keyboard-before-tap", keyboardWasVisible),
            ("diag-heading-scoped", scopedHeading.exists),
            ("diag-heading-global", globalExists),
            ("diag-heading-global-hit", globalExists && globalHeading.isHittable),
            ("diag-settings-marker", element([
                "Active synthetic workspace: A", "Active synthetic workspace: B",
            ]).exists),
        ]
        for (label, observed) in flags {
            stage(label + (observed ? "-yes" : "-no"))
        }
        navigationFailure(path, navigation: navigation, link: link)
    }

    private func route(_ path: String, title: String) throws {
        let paths = ["/modules/leads", "/settings", "/quotations", "/boq"]
        try require(paths.contains(path), "Only fixed synthetic preview routes are permitted")
        // Fabric attaches this identifier to its wrapper, which need not be a scrollView.
        let navigation = app.descendants(matching: .any)
            .matching(identifier: "workspace-navigation").firstMatch
        try require(navigation.waitForExistence(timeout: 30), "Preview navigation is missing")
        let link = navigation.descendants(matching: .any)
            .matching(identifier: "workspace-nav:" + path).firstMatch
        // This harness selects a phone, where the ordinary navigation scrolls
        // horizontally. Earlier steps may have left it at either end.
        for attempt in 0..<24 {
            if link.exists && link.isHittable { break }
            if attempt < 12 { navigation.swipeLeft() }
            else { navigation.swipeRight() }
        }
        let reachable = link.exists && link.isHittable
        if !reachable { navigationFailure(path, navigation: navigation, link: link) }
        try require(reachable, "Preview navigation item is unreachable")
        let keyboardWasVisible = app.keyboards.firstMatch.exists
        link.tap()
        // The heading owns this route identifier. Fabric can present it
        // outside the wrapper's XCTest descendants after navigation.
        let heading = app.descendants(matching: .any)
            .matching(identifier: "workspace-heading:" + path)
            .matching(NSPredicate(format: "label == %@", title)).firstMatch
        let arrived = heading.waitForExistence(timeout: 30)
        if !arrived {
            destinationFailure(path, title: title, navigation: navigation,
                               link: link, keyboardWasVisible: keyboardWasVisible)
        }
        try require(arrived, "Preview destination did not open")
    }

    private func waitForLeadRegister() throws {
        let sample = workspace == "A" ? "Sample villa enquiry" : "Sample office enquiry"
        try wait(["Open " + sample, sample])
    }

    private func draftEntryFailure(
        _ field: XCUIElement, previous: String?, expected: String, firstKey: Bool
    ) {
        stage("diag-draft-entry-failure")
        stage(firstKey ? "diag-draft-first-key" : "diag-draft-later-key")
        let found = field.exists
        let observed = found ? field.value as? String : nil
        stage(found ? "diag-draft-field-yes" : "diag-draft-field-no")
        stage(observed != nil ? "diag-draft-value-yes" : "diag-draft-value-no")
        stage(observed != nil && observed != previous ? "diag-draft-changed-yes" : "diag-draft-changed-no")
        stage(app.keyboards.firstMatch.exists ? "diag-draft-keyboard-yes" : "diag-draft-keyboard-no")
        if let observed {
            if observed == expected {
                stage("diag-draft-exact-after-timeout")
            } else if observed.lowercased() == expected.lowercased() {
                stage("diag-draft-case-only")
            } else if observed.count < expected.count {
                stage("diag-draft-shorter")
            } else if observed.count > expected.count {
                stage("diag-draft-longer")
            } else {
                stage("diag-draft-different-same-length")
            }
        }
    }

    private func createDraft(_ value: String) throws {
        try route("/modules/leads", title: "Leads")
        try waitForLeadRegister()
        stage("draft-register-ready")
        try tap(["New local draft"])
        try wait(["Saved locally · not submitted"])
        let field = app.textFields.matching(identifier: "draft-field:name").firstMatch
        try require(field.waitForExistence(timeout: 30) && field.isHittable, "Synthetic draft name field is missing")
        field.tap()
        let letters = Array(value)
        // Observe the controlled input after each keyboard event before sending
        // another. The exact value must still survive route changes and restart.
        for index in letters.indices {
            let previous = field.value as? String
            field.typeText(String(letters[index]))
            let expected = String(letters[...index])
            let changed = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
                field.value as? String == expected
            }, object: nil)
            let entered = XCTWaiter.wait(for: [changed], timeout: 30) == .completed
            if !entered {
                draftEntryFailure(field, previous: previous, expected: expected, firstKey: index == 0)
            }
            try require(entered, "Exact synthetic draft value was not entered")
        }
        // A subsequent register read and actual process restart independently
        // check persistence; a transient save badge alone is insufficient.
        try wait(["Saved locally · not submitted"])
        stage("draft-name-saved")
        try route("/modules/leads", title: "Leads")
        try wait(["Open " + value, value])
    }

    private func openDraft(_ value: String) throws {
        try route("/modules/leads", title: "Leads")
        try tap(["Open " + value, value])
        let field = app.textFields.matching(identifier: "draft-field:name").firstMatch
        try require(field.waitForExistence(timeout: 30), "Recovered draft field is missing")
        let restored = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
            field.value as? String == value
        }, object: nil)
        try require(XCTWaiter.wait(for: [restored], timeout: 30) == .completed, "Recovered raw draft value differs")
        try wait(["Saved locally · not submitted"])
    }

    private func switchWorkspace(to name: String) throws {
        try require(name == "A" || name == "B", "Only synthetic A/B workspaces are permitted")
        try route("/settings", title: "Sync & settings")
        try tap(["workspace-switch:" + name])
        let marker = app.descendants(matching: .any)
            .matching(identifier: "workspace-banner:" + name)
            .matching(NSPredicate(format: "label == %@", "V3 development · Isolated test workspace " + name + " · No production connection")).firstMatch
        let activated = marker.waitForExistence(timeout: 30)
        if !activated {
            try require(!element([
                "Some changes could not be saved. This workspace is still open; retry saving before switching."
            ]).exists, "Workspace switching stopped because local changes did not save")
            try require(!element(["The workspace could not be switched safely."]).exists,
                        "The workspace switch returned a storage failure")
        }
        try require(activated, "The expected workspace did not become active")
        workspace = name
    }

    private func absentDraft(_ value: String) throws {
        try route("/modules/leads", title: "Leads")
        try waitForLeadRegister()
        try require(!element(["Open " + value, value]).exists, "A draft crossed the synthetic workspace boundary")
    }

    private func quotation(create: Bool) throws {
        try route("/quotations", title: "Prepare quotation")
        try wait(["Draft saved on this device"])
        if create { try tap(["quotation-add-row"]) }
        for _ in 0..<12 {
            let total = app.descendants(matching: .any).matching(
                NSPredicate(format: "label MATCHES %@", "₹\\s*43,20,000\\.00")
            ).firstMatch
            if total.exists && total.isHittable { return }
            let scroll = try contentScroll()
            scroll.swipeUp()
        }
        XCTFail("The expected two-floor quotation total is missing")
        throw AcceptanceFailure.prerequisite
    }

    private func boq(create: Bool) throws {
        try route("/boq", title: "Construction BOQ")
        try wait(["Local draft"])
        if create {
            try tap(["boq-add-floor"])
            // Return to the header action if adding a floor shifted the scroll view.
            for _ in 0..<12 {
                let generate = element(["boq-generate-quantities"])
                if generate.exists && generate.isHittable { break }
                let scroll = try contentScroll()
                scroll.swipeDown()
            }
            try tap(["boq-generate-quantities"])
        }
        var countFound = false
        var floorsFound = false
        for _ in 0..<16 {
            let count = app.descendants(matching: .any).matching(
                NSPredicate(format: "label MATCHES %@", "[1-9][0-9]* calculated work items")
            ).firstMatch
            let floors = app.descendants(matching: .any).matching(
                NSPredicate(format: "label MATCHES %@", "Generated from 2 floor\\(s\\)\\.\\s+Quantities and units follow the shared Business OS calculation engine\\.")
            ).firstMatch
            countFound = countFound || count.exists
            floorsFound = floorsFound || floors.exists
            if countFound && floorsFound {
                try wait(["Local draft"])
                return
            }
            let scroll = try contentScroll()
            scroll.swipeUp()
        }
        XCTFail("The expected generated two-floor BOQ is missing")
        throw AcceptanceFailure.prerequisite
    }

    private func restart() throws {
        app.terminate()
        try require(app.wait(for: .notRunning, timeout: 30), "The previous preview process did not terminate")
        app.launch()
        try require(app.wait(for: .runningForeground, timeout: 30), "The standalone preview did not relaunch")
        try wait(["workspace-banner:" + workspace])
    }

    func testStandaloneLocalRecovery() throws {
        #if !targetEnvironment(simulator)
        XCTFail("Physical-device execution is not permitted by this harness")
        throw AcceptanceFailure.prerequisite
        #endif
        continueAfterFailure = false
        guard let simulator = ProcessInfo.processInfo.environment["SIMULATOR_UDID"], UUID(uuidString: simulator) != nil else {
            XCTFail("The simulator identity is unavailable")
            throw AcceptanceFailure.prerequisite
        }
        guard let expected = Bundle(for: StandalonePreviewTests.self).object(forInfoDictionaryKey: "BusinessOSExpectedSimulatorUDID") as? String,
              UUID(uuidString: expected) != nil else {
            XCTFail("The test bundle is missing a valid expected simulator identity")
            throw AcceptanceFailure.prerequisite
        }
        guard simulator.lowercased() == expected.lowercased() else {
            XCTFail("The UI test runner is not on the simulator owned by this run")
            throw AcceptanceFailure.prerequisite
        }
        stage("launch")
        app.launch()
        try require(app.wait(for: .runningForeground, timeout: 30), "The standalone preview did not launch")
        let connectivity = try wait(["Network available", "Offline · saved on device"])
        let observedConnectivity: String
        switch connectivity.label {
        case "Network available": observedConnectivity = "network-available"
        case "Offline · saved on device": observedConnectivity = "offline"
        default: throw AcceptanceFailure.prerequisite
        }
        try route("/settings", title: "Sync & settings")
        try wait(["Active synthetic workspace: A"])
        try absentDraft(draftA)
        try absentDraft(draftB)
        stage("draft-a")
        try createDraft(draftA)
        stage("quotation")
        try quotation(create: true)
        stage("boq")
        try boq(create: true)
        stage("workspace-b")
        try switchWorkspace(to: "B")
        try absentDraft(draftA)
        try createDraft(draftB)
        try switchWorkspace(to: "A")
        try absentDraft(draftB)
        stage("restart-a")
        try restart()
        try openDraft(draftA)
        stage("recover-calculations")
        try quotation(create: false)
        try boq(create: false)
        try switchWorkspace(to: "B")
        try absentDraft(draftA)
        stage("restart-b")
        try restart()
        try openDraft(draftB)
        stage("complete")
        let result: [String: Any] = [
            "version": 1, "bundleIdentifier": bundleIdentifier,
            "simulatorUDID": simulator, "observedConnectivity": observedConnectivity,
            "standaloneLaunch": true, "localDraftRecovered": true,
            "workspaceIsolation": true, "bothWorkspacesRecovered": true,
            "quotationRecovered": true, "boqRecovered": true,
        ]
        let data = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        guard let text = String(data: data, encoding: .utf8) else { throw AcceptanceFailure.prerequisite }
        print("BUSINESS_OS_IOS_ACCEPTANCE=" + text)
    }
}
