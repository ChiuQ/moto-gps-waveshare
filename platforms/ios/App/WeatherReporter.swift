import CoreLocation
import Foundation
import SwiftUI

/// Low-frequency Open-Meteo feed for the round display weather page.
/// No API key is required; the phone only sends the compact v1 weather frame
/// to the device after the ESP32 advertises the weather capability.
@MainActor
final class WeatherReporter: NSObject, ObservableObject {
    static let shared = WeatherReporter()

    @Published private(set) var status = "天气尚未更新"
    @Published private(set) var lastUpdate: Date?
    var onUpdate: ((MotoBLEWeatherInput, String) -> Void)?

    private let manager = CLLocationManager()
    private var locationContinuation: CheckedContinuation<CLLocation, Error>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    /// Battery-friendly cadence used while the round display is connected.
    /// Weather changes slowly; 30 minutes avoids repeated Core Location and
    /// network wake-ups without leaving the gauge stale for long.
    static let periodicRefreshInterval: TimeInterval = 30 * 60

    /// Prepares location authorization only. Actual refresh scheduling is
    /// owned by AppModel so it can pause whenever the round display disconnects.
    func start() {
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
        }
    }

    func refresh(force: Bool = false) async {
        if !force, let lastUpdate, Date().timeIntervalSince(lastUpdate) < 480 { return }
        do {
            let location = try await currentLocation()
            let (input, summary) = try await fetch(location)
            lastUpdate = Date()
            status = summary
            onUpdate?(input, summary)
        } catch {
            status = "天气获取失败：\(error.localizedDescription)"
        }
    }

    /// Used for automatic refreshes (BLE connect / periodic timer).
    /// Skips duplicate work when a manual refresh just completed.
    func refreshIfNeeded(minimumAge: TimeInterval) async {
        if let lastUpdate, Date().timeIntervalSince(lastUpdate) < minimumAge { return }
        await refresh(force: true)
    }

    private func currentLocation() async throws -> CLLocation {
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
            try await Task.sleep(for: .milliseconds(600))
        default:
            break
        }
        guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus) else {
            throw NSError(domain: "WeatherReporter", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "未获得定位权限"])
        }
        return try await withCheckedThrowingContinuation { continuation in
            locationContinuation = continuation
            manager.requestLocation()
        }
    }

    private func fetch(_ location: CLLocation) async throws -> (MotoBLEWeatherInput, String) {
        let lat = location.coordinate.latitude
        let lon = location.coordinate.longitude
        let urlString = "https://api.open-meteo.com/v1/forecast?latitude=\(lat)&longitude=\(lon)&current=temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m&hourly=temperature_2m,weather_code,precipitation_probability,precipitation&forecast_days=2&timezone=auto"
        guard let url = URL(string: urlString) else {
            throw URLError(.badURL)
        }
        let (data, response) = try await URLSession.shared.data(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else {
            throw URLError(.badServerResponse)
        }
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let current = json["current"] as? [String: Any],
              let temperature = current["temperature_2m"] as? NSNumber else {
            throw URLError(.cannotParseResponse)
        }
        let input = MotoBLEWeatherInput()
        input.temperatureC = Int16(temperature.doubleValue.rounded())
        let code = (current["weather_code"] as? NSNumber)?.intValue ?? 0
        input.icon = Self.icon(for: code)
        if let humidity = current["relative_humidity_2m"] as? NSNumber {
            input.humidity = UInt8(min(100, max(0, humidity.intValue)))
        }
        if let wind = current["wind_speed_10m"] as? NSNumber {
            input.windKPH = UInt16(min(65_534, max(0, wind.doubleValue.rounded())))
        }

        let place = await Self.placeName(for: location)
        // Protocol frame fields are u8-length-prefixed and capped at 48 UTF-8
        // bytes. Chinese place names can exceed that (3 bytes per character),
        // which used to make encodeWeather fail validation. Clamp to whole
        // characters so the weather frame is always encodable.
        input.place = Self.utf8Clamped(place, maxBytes: 48)
        input.condition = Self.utf8Clamped(Self.condition(for: input.icon), maxBytes: 48)

        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
        let now = Date()
        var hours: [MotoBLEWeatherHourInput] = []
        if let hourly = json["hourly"] as? [String: Any],
           let times = hourly["time"] as? [String],
           let temps = hourly["temperature_2m"] as? [NSNumber],
           let codes = hourly["weather_code"] as? [NSNumber] {
            for index in times.indices where hours.count < 5 {
                guard let date = formatter.date(from: times[index]), date > now,
                      temps.indices.contains(index), codes.indices.contains(index) else { continue }
                let hour = MotoBLEWeatherHourInput()
                hour.hour = UInt8(Calendar.current.component(.hour, from: date))
                hour.temperatureC = Int8(temps[index].doubleValue.rounded())
                hour.icon = Self.icon(for: codes[index].intValue)
                if let probability = hourly["precipitation_probability"] as? [NSNumber],
                   probability.indices.contains(index) {
                    hour.precipitationProbability =
                        UInt8(min(100, max(0, probability[index].intValue)))
                }
                if let amounts = hourly["precipitation"] as? [NSNumber],
                   amounts.indices.contains(index) {
                    let tenths = (amounts[index].doubleValue * 10).rounded()
                    hour.precipitation10mm = UInt8(min(255, max(0, tenths)))
                }
                hours.append(hour)
            }
        }
        input.hours = hours
        let summary = "\(place) \(input.condition) \(input.temperatureC)°"
        return (input, summary)
    }

    /// Truncate a string to at most `maxBytes` UTF-8 bytes on a character
    /// boundary, so CJK text never produces an oversized / invalid frame.
    private static func utf8Clamped(_ value: String, maxBytes: Int) -> String {
        var result = ""
        var used = 0
        for ch in value {
            let count = String(ch).utf8.count
            if used + count > maxBytes { break }
            result.append(ch)
            used += count
        }
        return result
    }

    private static func placeName(for location: CLLocation) async -> String {
        let marks = try? await CLGeocoder().reverseGeocodeLocation(location, preferredLocale: Locale(identifier: "zh_CN"))
        guard let place = marks?.first else { return "当前位置" }
        return place.subLocality ?? place.locality ?? place.administrativeArea ?? "当前位置"
    }

    /// WMO weather code to the icon vocabulary shared with the ESP32 UI.
    static func icon(for code: Int) -> UInt8 {
        switch code {
        case 0: return 0
        case 1, 2: return 2
        case 3, 45, 48: return 3
        case 51...57: return 4
        case 61...67, 80...82: return 5
        case 71...77, 85, 86: return 7
        case 95, 96, 99: return 9
        default: return 3
        }
    }

    static func condition(for icon: UInt8) -> String {
        switch icon {
        case 0: return "晴"
        case 2: return "多云"
        case 3: return "阴"
        case 4: return "小雨"
        case 5: return "雨"
        case 7: return "雪"
        case 9: return "雷阵雨"
        default: return "天气"
        }
    }
}

extension WeatherReporter: @preconcurrency CLLocationManagerDelegate {
    nonisolated func locationManager(_ manager: CLLocationManager,
                                     didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last else { return }
        Task { @MainActor [weak self] in
            let continuation = self?.locationContinuation
            self?.locationContinuation = nil
            continuation?.resume(returning: location)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager,
                                     didFailWithError error: Error) {
        Task { @MainActor [weak self] in
            let continuation = self?.locationContinuation
            self?.locationContinuation = nil
            continuation?.resume(throwing: error)
        }
    }
}
