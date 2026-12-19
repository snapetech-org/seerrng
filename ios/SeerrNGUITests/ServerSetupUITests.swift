import XCTest
import Network

final class ServerSetupUITests: XCTestCase {
    func testActualOriginRemainsVisibleAcrossSignInRedirects() throws {
        // Changed only in the historical comparison checkout, never production.
        let historicalBaseline = false
        let first = try OriginFixtureServer(port: 18771, target: 18772)
        let second = try OriginFixtureServer(port: 18772, target: 18772)
        defer { first.stop(); second.stop() }
        let app = XCUIApplication()
        // Close the web view before tearing down its local origins.
        defer {
            app.terminate()
            XCTAssertTrue(app.wait(for: .notRunning, timeout: 10))
        }
        app.launchArguments.append("-reset-server-data")
        app.launch()
        XCTAssertTrue(app.buttons["addServerButton"].waitForExistence(timeout: 10))
        app.buttons["addServerButton"].tap()
        let nameField = app.textFields["serverNameField"]
        tapTextFieldAndWaitForKeyboard(nameField, in: app)
        nameField.typeText("Saved server")
        let addressField = app.textFields["serverURLField"]
        tapTextFieldAndWaitForKeyboard(addressField, in: app)
        addressField.typeText("http://127.0.0.1:18771")
        app.buttons["saveServerButton"].tap()
        let warning = app.alerts["Use an unencrypted HTTP connection?"]
        XCTAssertTrue(warning.waitForExistence(timeout: 5))
        warning.buttons["Use HTTP"].tap()
        waitForSavedServer("Saved server", in: app)
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'connectServer_'" )).firstMatch.tap()
        XCTAssertTrue(app.webViews.staticTexts["Origin fixture"].waitForExistence(timeout: 20))
        let menu = app.buttons["activeServerMenu"]
        XCTAssertTrue(menu.label.contains(historicalBaseline ? "Saved server" : "http://127.0.0.1:18771"))
        captureOrigin("origin-initial", app: app)
        // Page-initiated redirects may stay embedded. Cross-origin hyperlinks
        // deliberately require the separate external-link confirmation.
        app.webViews.buttons["Continue sign-in"].tap()
        XCTAssertTrue(app.webViews.staticTexts["Redirected origin fixture"].waitForExistence(timeout: 20))
        XCTAssertTrue(menu.label.contains(historicalBaseline ? "Saved server" : "http://127.0.0.1:18772"))
        XCTAssertTrue(app.staticTexts["HTTP connection is not encrypted"].exists)
        captureOrigin("origin-redirect", app: app)

        // An intentionally unresolvable address exercises long-origin display
        // without involving an external provider or a live account.
        app.buttons["Servers"].tap()
        app.buttons["Actions for Saved server"].tap()
        app.buttons["Edit"].tap()
        let address = app.textFields["serverURLField"]
        XCTAssertTrue(address.waitForExistence(timeout: 10))
        tapTextFieldAndWaitForKeyboard(address, in: app)
        address.clearAndEnterText("https://trusted.example.com.untrusted-host.example.invalid")
        app.buttons["saveServerButton"].tap()
        waitForSavedServer("Saved server", in: app)
        app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'connectServer_'" )).firstMatch.tap()
        XCTAssertTrue(menu.waitForExistence(timeout: 20))
        XCTAssertTrue(menu.label.contains(historicalBaseline ? "Saved server" : "https://trusted.example.com.untrusted-host.example.invalid:443"))
        XCTAssertFalse(app.staticTexts["HTTP connection is not encrypted"].exists)
        assertOriginStaysBetweenToolbarControls(menu, app: app)
        captureOrigin("origin-long", app: app)
        app.buttons["Servers"].tap()
        waitForSavedServer("Saved server", in: app)
    }

    private func assertOriginStaysBetweenToolbarControls(_ menu: XCUIElement, app: XCUIApplication) {
        let servers = app.buttons["Servers"]
        let unlock = app.buttons["Lifetime access"]
        XCTAssertTrue(servers.exists)
        XCTAssertTrue(unlock.exists)
        XCTAssertGreaterThan(menu.frame.width, 0)
        XCTAssertGreaterThanOrEqual(menu.frame.minX, servers.frame.maxX)
        XCTAssertLessThanOrEqual(menu.frame.maxX, unlock.frame.minX)
        XCTAssertTrue(servers.isHittable)
        XCTAssertTrue(unlock.isHittable)
    }

    private func captureOrigin(_ name: String, app: XCUIApplication) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func testFirstLaunchCanAddAndSaveAnHTTPSSeerrNGServer() {
        let app = XCUIApplication()
        registerApplicationCleanup(app)
        app.launchArguments.append("-reset-server-data")
        app.launch()

        let addButton = app.buttons["addServerButton"]
        XCTAssertTrue(addButton.waitForExistence(timeout: 5))
        addButton.tap()

        let nameField = app.textFields["serverNameField"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 5))
        tapTextFieldAndWaitForKeyboard(nameField, in: app)
        nameField.typeText("Home server")

        let addressField = app.textFields["serverURLField"]
        tapTextFieldAndWaitForKeyboard(addressField, in: app)
        addressField.typeText("media.example.test/library/")
        app.buttons["saveServerButton"].tap()

        XCTAssertTrue(app.staticTexts["Home server"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["https://media.example.test/library"].exists)
    }

    func testHTTPRequiresAnExplicitWarningConfirmation() {
        let app = XCUIApplication()
        registerApplicationCleanup(app)
        app.launchArguments.append("-reset-server-data")
        app.launch()
        app.buttons["addServerButton"].tap()

        let nameField = app.textFields["serverNameField"]
        tapTextFieldAndWaitForKeyboard(nameField, in: app)
        nameField.typeText("Local server")
        let addressField = app.textFields["serverURLField"]
        tapTextFieldAndWaitForKeyboard(addressField, in: app)
        addressField.typeText("http://192.168.1.5:5055")
        app.buttons["saveServerButton"].tap()

        let warning = app.alerts["Use an unencrypted HTTP connection?"]
        XCTAssertTrue(warning.waitForExistence(timeout: 3))
        warning.buttons["Use HTTP"].tap()

        XCTAssertTrue(app.staticTexts["Local server"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["HTTP is not encrypted"].exists)
    }

    func testCanKeepMultipleServersAndEditOrRemoveOne() {
        let app = XCUIApplication()
        registerApplicationCleanup(app)
        app.launchArguments.append("-reset-server-data")
        app.launch()
        app.buttons["addServerButton"].tap()

        let homeNameField = app.textFields["serverNameField"]
        tapTextFieldAndWaitForKeyboard(homeNameField, in: app)
        homeNameField.typeText("Home")
        let homeAddressField = app.textFields["serverURLField"]
        tapTextFieldAndWaitForKeyboard(homeAddressField, in: app)
        homeAddressField.typeText("home.example.test")
        app.buttons["saveServerButton"].tap()
        waitForSavedServer("Home", in: app)

        let addAnotherServerButton = app.buttons["addServerToolbarButton"]
        XCTAssertTrue(addAnotherServerButton.waitForExistence(timeout: 10))
        XCTAssertTrue(
            addAnotherServerButton.isHittable,
            "The add-server toolbar button should be available after saving a server."
        )
        addAnotherServerButton.tap()
        let nameField = app.textFields["serverNameField"]
        XCTAssertTrue(nameField.waitForExistence(timeout: 20))
        tapTextFieldAndWaitForKeyboard(nameField, in: app)
        nameField.typeText("Office")
        let addressField = app.textFields["serverURLField"]
        XCTAssertTrue(addressField.waitForExistence(timeout: 20))
        tapTextFieldAndWaitForKeyboard(addressField, in: app)
        addressField.typeText("office.example.test")
        app.buttons["saveServerButton"].tap()
        waitForSavedServer("Office", in: app)

        let officeActions = app.buttons["Actions for Office"]
        XCTAssertTrue(officeActions.waitForExistence(timeout: 20))
        officeActions.tap()
        app.buttons["Edit"].tap()
        XCTAssertTrue(nameField.waitForExistence(timeout: 20))
        tapTextFieldAndWaitForKeyboard(nameField, in: app)
        nameField.clearAndEnterText("Work")
        app.buttons["saveServerButton"].tap()
        waitForSavedServer("Work", in: app)
        XCTAssertTrue(app.staticTexts["Home"].exists)

        let workActions = app.buttons["Actions for Work"]
        XCTAssertTrue(workActions.waitForExistence(timeout: 20))
        workActions.tap()
        app.buttons["Delete Work"].tap()
        let deletionAlert = app.alerts["Delete server?"]
        XCTAssertTrue(deletionAlert.waitForExistence(timeout: 3))
        deletionAlert.buttons["Delete"].tap()

        app.terminate()
        XCTAssertTrue(app.wait(for: .notRunning, timeout: 10))
        let relaunchedApp = XCUIApplication()
        registerApplicationCleanup(relaunchedApp)
        relaunchedApp.launch()
        XCTAssertTrue(relaunchedApp.staticTexts["Home"].waitForExistence(timeout: 5))
        XCTAssertFalse(relaunchedApp.staticTexts["Work"].exists)
    }

    private func registerApplicationCleanup(_ app: XCUIApplication) {
        addTeardownBlock {
            guard app.state != .notRunning else { return }
            app.terminate()
            XCTAssertTrue(
                app.wait(for: .notRunning, timeout: 10),
                "The app should terminate before the next UI test starts."
            )
        }
    }

    private func waitForSavedServer(_ name: String, in app: XCUIApplication) {
        let saveButton = app.buttons["saveServerButton"]
        XCTAssertTrue(saveButton.waitForNonExistence(timeout: 30), "The server editor should close after saving \(name).")
        XCTAssertTrue(app.staticTexts[name].waitForExistence(timeout: 30), "The server list should show \(name) after saving.")
    }
}

private final class OriginFixtureServer {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "seerrng.origin-fixture")
    init(port: UInt16, target: UInt16) throws {
        listener = try NWListener(using: .tcp, on: NWEndpoint.Port(rawValue: port)!)
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { state in
            if case .ready = state { ready.signal() }
            if case .failed = state { ready.signal() }
        }
        listener.newConnectionHandler = { connection in
            connection.start(queue: self.queue)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, _, _ in
                let request = String(data: data ?? Data(), encoding: .utf8) ?? ""
                let body = "<html><meta name=viewport content='width=device-width'><body style='padding:72px 20px;font:18px sans-serif'><h1>\(port == target ? "Redirected origin fixture" : "Origin fixture")</h1><p>Check the server address above before signing in.</p><button onclick=\"location.href='/redirect'\">Continue sign-in</button></body></html>"
                let response = request.hasPrefix("GET /redirect ")
                    ? "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:\(target)/auth\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    : "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
                connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in connection.cancel() })
            }
        }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success else {
            listener.cancel()
            throw NSError(domain: "OriginFixtureServer", code: 1)
        }
    }
    func stop() { listener.cancel() }
}

private func tapTextFieldAndWaitForKeyboard(_ field: XCUIElement, in app: XCUIApplication) {
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    let keyboard = app.keyboards.firstMatch
    for _ in 0..<2 {
        field.tap()
        if keyboard.waitForExistence(timeout: 5) { return }
    }
    XCTFail("Tapping the text field did not present the keyboard.")
}

private extension XCUIElement {
    func clearAndEnterText(_ text: String) {
        guard let currentValue = value as? String else {
            typeText(text)
            return
        }
        let delete = String(repeating: XCUIKeyboardKey.delete.rawValue, count: currentValue.count)
        typeText(delete + text)
    }
}
