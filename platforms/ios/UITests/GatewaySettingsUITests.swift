import XCTest

/// 网关设置入口已恢复。这两个用例守住两件事：
/// 1) 首页与设置里都能进入「导航网关」，可保存地址；
/// 2) 路线预览页出现出行方式选择（驾车 / 摩托 / 骑行 / 步行）。
final class GatewaySettingsUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    func testGatewayEntryRestoredInSettings() {
        let app = XCUIApplication()
        app.launchArguments = ["--moto-ui-offline", "--moto-reset-gateway"]
        app.launch()

        XCTAssertTrue(app.textFields["destination-search-field"].waitForExistence(timeout: 10))
        // 未设置网关时，首页出现引导卡片
        XCTAssertTrue(app.buttons["gateway-setup-button"].waitForExistence(timeout: 5))

        let settings = app.buttons["settings-button"]
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        settings.tap()
        XCTAssertTrue(app.buttons["settings-done"].waitForExistence(timeout: 5))
        // 设置页出现「导航网关」入口
        XCTAssertTrue(app.buttons["gateway-settings-button"].waitForExistence(timeout: 5))
        keepScreenshot(app, "Settings with gateway entry")

        app.buttons["gateway-settings-button"].tap()
        let field = app.descendants(matching: .any).matching(identifier: "gateway-address-field").firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("https://nav.example.com/moto-gps/api")
        app.buttons["gateway-save-button"].tap()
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
