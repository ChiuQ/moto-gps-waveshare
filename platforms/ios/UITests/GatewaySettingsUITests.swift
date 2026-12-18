import XCTest

/// 网关入口已经移除。这两个用例守住两件事：
/// 1) 设置里不再出现「导航网关」，首页搜索照常可用；
/// 2) 路线预览页出现出行方式选择（驾车 / 摩托 / 骑行 / 步行）。
final class GatewaySettingsUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    func testGatewayEntryIsGoneFromSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--moto-ui-offline"]
        app.launch()

        XCTAssertTrue(app.textFields["destination-search-field"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["gateway-setup-button"].exists)

        let settings = app.buttons["settings-button"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.tap()
        XCTAssertTrue(app.buttons["settings-done"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["gateway-settings-button"].exists)
        keepScreenshot(app, "Settings without gateway entry")

        app.buttons["settings-done"].tap()
        XCTAssertTrue(app.textFields["destination-search-field"].waitForExistence(timeout: 5))
    }

    func testTravelModePickerAppearsOnRoutePreview() {
        let app = XCUIApplication()
        app.launchArguments = [
            "--moto-ui-offline", "--moto-ui-fixture-route",
            "-MotoGPS.GatewayBaseURL.v1", "https://gateway.moto.test/api/",
        ]
        app.launch()

        XCTAssertTrue(app.buttons["route-option-0"].waitForExistence(timeout: 10))
        for identifier in [
            "travel-mode-driving",
            "travel-mode-motorcycle",
            "travel-mode-cycling",
            "travel-mode-walking",
        ] {
            XCTAssertTrue(app.buttons[identifier].waitForExistence(timeout: 3), "缺少 \(identifier)")
        }
        keepScreenshot(app, "Travel mode picker")

        app.buttons["travel-mode-walking"].tap()
        XCTAssertTrue(app.buttons["travel-mode-walking"].waitForExistence(timeout: 3))
    }

    private func keepScreenshot(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
