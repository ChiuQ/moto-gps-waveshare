import CoreLocation
import Foundation
import MapKit
import MotoNavigationCore

/// Local, zero-key routing and place search built on Apple's MapKit.
///
/// The project's own gateway remains the primary source; this type is the
/// fallback used when no gateway is configured (or when the gateway cannot be
/// reached), so the round display keeps receiving the very same
/// `RoutePlan` / `PlaceSearchResult` payloads it always received.
///
/// Coordinate handling: MapKit geometry inside mainland China is already in
/// the shifted (GCJ-02) space that the firmware expects, while CoreLocation
/// fixes are WGS-84. Conversions are applied at the boundary so the BLE
/// payload is unchanged.
enum MotoLocalGeo {
    private static let semiMajorAxis = 6_378_245.0
    private static let eccentricitySquared = 0.006_693_421_622_965_943

    static func outOfChina(latitude: Double, longitude: Double) -> Bool {
        !(73.66 ... 135.05).contains(longitude) || !(3.86 ... 53.55).contains(latitude)
    }

    private static func transformLatitude(_ x: Double, _ y: Double) -> Double {
        var ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * sqrt(abs(x))
        ret += (20.0 * sin(6.0 * x * .pi) + 20.0 * sin(2.0 * x * .pi)) * 2.0 / 3.0
        ret += (20.0 * sin(y * .pi) + 40.0 * sin(y / 3.0 * .pi)) * 2.0 / 3.0
        ret += (160.0 * sin(y / 12.0 * .pi) + 320.0 * sin(y * .pi / 30.0)) * 2.0 / 3.0
        return ret
    }

    private static func transformLongitude(_ x: Double, _ y: Double) -> Double {
        var ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * sqrt(abs(x))
        ret += (20.0 * sin(6.0 * x * .pi) + 20.0 * sin(2.0 * x * .pi)) * 2.0 / 3.0
        ret += (20.0 * sin(x * .pi) + 40.0 * sin(x / 3.0 * .pi)) * 2.0 / 3.0
        ret += (150.0 * sin(x / 12.0 * .pi) + 300.0 * sin(x / 30.0 * .pi)) * 2.0 / 3.0
        return ret
    }

    /// WGS-84 -> GCJ-02.
    static func wgs84ToGcj02(latitude: Double, longitude: Double) -> (latitude: Double, longitude: Double) {
        if outOfChina(latitude: latitude, longitude: longitude) {
            return (latitude, longitude)
        }
        var dLat = transformLatitude(longitude - 105.0, latitude - 35.0)
        var dLon = transformLongitude(longitude - 105.0, latitude - 35.0)
        let radLat = latitude / 180.0 * .pi
        var magic = sin(radLat)
        magic = 1 - eccentricitySquared * magic * magic
        let sqrtMagic = sqrt(magic)
        dLat = (dLat * 180.0) / ((semiMajorAxis * (1 - eccentricitySquared)) / (magic * sqrtMagic) * .pi)
        dLon = (dLon * 180.0) / (semiMajorAxis / sqrtMagic * cos(radLat) * .pi)
        return (latitude + dLat, longitude + dLon)
    }

    /// GCJ-02 -> WGS-84 (iterative inverse, accurate to well under a metre).
    static func gcj02ToWgs84(latitude: Double, longitude: Double) -> (latitude: Double, longitude: Double) {
        if outOfChina(latitude: latitude, longitude: longitude) {
            return (latitude, longitude)
        }
        var wgsLat = latitude
        var wgsLon = longitude
        for _ in 0 ..< 4 {
            let shifted = wgs84ToGcj02(latitude: wgsLat, longitude: wgsLon)
            wgsLat -= shifted.latitude - latitude
            wgsLon -= shifted.longitude - longitude
        }
        return (wgsLat, wgsLon)
    }
}

/// Runs MapKit route planning and place search, converting the results into the
/// project's own navigation payloads.
final class MapKitLocalRouter: @unchecked Sendable {
    static let shared = MapKitLocalRouter()

    private init() {}

    // MARK: - Routes

    func routeOptions(for request: RouteRequest) async throws -> [RoutePlan] {
        let plans = try await plans(for: request)
        guard !plans.isEmpty else { throw MapKitLocalRouterError.noRoute }
        return Array(plans.prefix(3))
    }

    func route(for request: RouteRequest) async throws -> RouteEnvelope {
        let plans = try await plans(for: request)
        guard let first = plans.first else { throw MapKitLocalRouterError.noRoute }
        return RouteEnvelope(requestID: request.requestID, route: first)
    }

    private func plans(for request: RouteRequest) async throws -> [RoutePlan] {
        guard request.origin.isValid, request.destination.isValid else {
            throw MapKitLocalRouterError.invalidRequest
        }
        let origin = MotoLocalGeo.wgs84ToGcj02(
            latitude: request.origin.latitudeDeg,
            longitude: request.origin.longitudeDeg
        )
        let destination = MotoLocalGeo.wgs84ToGcj02(
            latitude: request.destination.latitudeDeg,
            longitude: request.destination.longitudeDeg
        )
        let mode = MotoTravelModeStore.shared.mode
        let routes = try await calculateRoutes(
            from: CLLocationCoordinate2D(latitude: origin.latitude, longitude: origin.longitude),
            to: CLLocationCoordinate2D(latitude: destination.latitude, longitude: destination.longitude),
            mode: mode
        )
        guard !routes.isEmpty else { throw MapKitLocalRouterError.noRoute }

        let generatedAt = UInt64(Date().timeIntervalSince1970 * 1000)
        var seen = Set<String>()
        var plans: [RoutePlan] = []
        for (index, route) in routes.enumerated() {
            let polyline = Self.gcjPolyline(of: route.polyline)
            guard polyline.count >= 2, route.distance > 0, route.expectedTravelTime > 0 else { continue }
            let routeID = "mapkit-\(generatedAt)-\(index)"
            guard seen.insert(routeID).inserted else { continue }
            let maneuvers = Self.maneuvers(from: route, totalDistanceM: route.distance)
            plans.append(
                RoutePlan(
                    routeID: routeID,
                    provider: "mapkit",
                    generatedAtMs: generatedAt,
                    totalDistanceM: route.distance,
                    totalDurationS: max(1, Int(mode.estimatedDuration(
                        distanceM: route.distance,
                        mapKitSeconds: route.expectedTravelTime
                    ))),
                    polyline: polyline,
                    maneuvers: maneuvers,
                    traffic: []
                )
            )
        }
        return plans
    }

    private func calculateRoutes(
        from origin: CLLocationCoordinate2D,
        to destination: CLLocationCoordinate2D,
        mode: MotoTravelMode
    ) async throws -> [MKRoute] {
        let request = MKDirections.Request()
        request.source = MKMapItem(placemark: MKPlacemark(coordinate: origin))
        request.destination = MKMapItem(placemark: MKPlacemark(coordinate: destination))
        request.transportType = mode.mapKitTransport
        request.requestsAlternateRoutes = true
        let directions = MKDirections(request: request)
        return try await withCheckedThrowingContinuation {
            (continuation: CheckedContinuation<[MKRoute], Error>) in
            DispatchQueue.main.async {
                directions.calculate { response, error in
                    if let error {
                        continuation.resume(throwing: error)
                        return
                    }
                    continuation.resume(returning: response?.routes ?? [])
                }
            }
        }
    }

    private static func gcjPolyline(of polyline: MKPolyline) -> [GCJ02Point] {
        let count = polyline.pointCount
        guard count > 0 else { return [] }
        var coordinates = [CLLocationCoordinate2D](
            repeating: kCLLocationCoordinate2DInvalid,
            count: count
        )
        polyline.getCoordinates(&coordinates, range: NSRange(location: 0, length: count))
        return coordinates
            .filter { CLLocationCoordinate2DIsValid($0) }
            .map { GCJ02Point(longitudeDeg: $0.longitude, latitudeDeg: $0.latitude) }
    }

    // MARK: - Maneuvers

    private static func maneuvers(from route: MKRoute, totalDistanceM: Double) -> [RouteManeuver] {
        var result: [RouteManeuver] = []
        var offset: Double = 0
        var nextID: UInt32 = 1
        for (index, step) in route.steps.enumerated() {
            let instruction = step.instructions.trimmingCharacters(in: .whitespacesAndNewlines)
            if index > 0, !instruction.isEmpty {
                let type = maneuverType(for: instruction)
                if type != .continue {
                    result.append(
                        RouteManeuver(
                            id: nextID,
                            type: type,
                            routeOffsetM: offset,
                            roadName: roadName(in: instruction),
                            instruction: instruction
                        )
                    )
                    nextID += 1
                }
            }
            offset += step.distance
        }
        result.append(
            RouteManeuver(
                id: nextID,
                type: .arrive,
                routeOffsetM: max(totalDistanceM, offset),
                roadName: "",
                instruction: "到达目的地"
            )
        )
        return result
    }

    private static func maneuverType(for instruction: String) -> ManeuverType {
        if instruction.contains("到达") || instruction.contains("目的地") || instruction.contains("终点") {
            return .arrive
        }
        if instruction.contains("掉头") {
            return .uTurnLeft
        }
        if instruction.contains("环岛") || instruction.contains("转盘") {
            return .roundabout
        }
        if instruction.contains("靠左") || instruction.contains("稍向左") || instruction.contains("左前方") {
            return .slightLeft
        }
        if instruction.contains("靠右") || instruction.contains("稍向右") || instruction.contains("右前方") {
            return .slightRight
        }
        if instruction.contains("左") {
            return .left
        }
        if instruction.contains("右") {
            return .right
        }
        return .continue
    }

    private static func roadName(in instruction: String) -> String {
        guard let range = instruction.range(of: "进入") else { return "" }
        var name = String(instruction[range.upperBound...])
        for separator in ["，", ",", "。", "；", ";"] {
            if let cut = name.range(of: separator) {
                name = String(name[..<cut.lowerBound])
            }
        }
        return name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: - Places

    func searchPlaces(keywords: String, near origin: WGS84Point?) async throws -> [PlaceSearchResult] {
        let query = keywords.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 2 else { return [] }

        var center: CLLocationCoordinate2D?
        if let origin, origin.isValid {
            let shifted = MotoLocalGeo.wgs84ToGcj02(
                latitude: origin.latitudeDeg,
                longitude: origin.longitudeDeg
            )
            center = CLLocationCoordinate2D(latitude: shifted.latitude, longitude: shifted.longitude)
        }

        let request = MKLocalSearch.Request()
        request.naturalLanguageQuery = query
        if let center {
            request.region = MKCoordinateRegion(
                center: center,
                span: MKCoordinateSpan(latitudeDelta: 0.25, longitudeDelta: 0.25)
            )
        }
        let search = MKLocalSearch(request: request)
        let response = try await withCheckedThrowingContinuation {
            (continuation: CheckedContinuation<MKLocalSearch.Response, Error>) in
            DispatchQueue.main.async {
                search.start { response, error in
                    if let error {
                        continuation.resume(throwing: error)
                        return
                    }
                    guard let response else {
                        continuation.resume(throwing: MapKitLocalRouterError.noRoute)
                        return
                    }
                    continuation.resume(returning: response)
                }
            }
        }

        var results: [PlaceSearchResult] = []
        for item in response.mapItems {
            let placemark = item.placemark
            let coordinate = placemark.coordinate
            guard CLLocationCoordinate2DIsValid(coordinate) else { continue }
            let wgs = MotoLocalGeo.gcj02ToWgs84(
                latitude: coordinate.latitude,
                longitude: coordinate.longitude
            )
            let name = item.name ?? placemark.name ?? ""
            guard !name.isEmpty else { continue }
            let latitude = wgs.latitude
            let longitude = wgs.longitude
            let city = placemark.locality ?? placemark.administrativeArea ?? ""
            let district = placemark.subLocality ?? ""
            let identifier = String(
                format: "mapkit:%.6f,%.6f:%@",
                latitude,
                longitude,
                name
            )
            var distanceM: Double?
            if let origin, origin.isValid {
                let from = CLLocation(latitude: origin.latitudeDeg, longitude: origin.longitudeDeg)
                let to = CLLocation(latitude: latitude, longitude: longitude)
                distanceM = from.distance(from: to)
            }
            results.append(
                PlaceSearchResult(
                    id: identifier,
                    name: name,
                    address: placemark.title ?? "",
                    city: city,
                    district: district,
                    displayArea: [city, district].filter { !$0.isEmpty }.joined(separator: " "),
                    location: WGS84Point(longitudeDeg: longitude, latitudeDeg: latitude),
                    distanceM: distanceM
                )
            )
            if results.count >= 8 { break }
        }
        return results
    }
}

enum MapKitLocalRouterError: LocalizedError {
    case noRoute
    case invalidRequest

    var errorDescription: String? {
        switch self {
        case .noRoute:
            "没有找到可用路线，请换个终点试试"
        case .invalidRequest:
            "起点或终点坐标无效"
        }
    }
}

extension URL {
    /// Placeholder gateways (example.invalid and friends) are treated as
    /// "no gateway configured" so the app falls back to on-device routing
    /// without waiting for a 15 second HTTP timeout.
    var isPlaceholderGateway: Bool {
        guard let host = host?.lowercased() else { return true }
        return host == "example.invalid" || host.hasSuffix(".invalid")
    }
}
