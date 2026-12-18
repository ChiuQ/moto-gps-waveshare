import Foundation
import MapKit

/// 圆屏导航可选的出行方式。
///
/// MapKit 只能给出两种几何：驾车与步行。「摩托」复用驾车路网，「骑行」
/// 复用步行路网，再用各自的巡航速度重算预计时间，这样手机与圆屏上显示的
/// 时间才贴近真实骑行，而不是把自行车当成走路、把摩托车当成轿车。
enum MotoTravelMode: String, CaseIterable, Identifiable, Sendable {
    case driving
    case motorcycle
    case cycling
    case walking

    var id: String { rawValue }

    var title: String {
        switch self {
        case .driving: "驾车"
        case .motorcycle: "摩托"
        case .cycling: "骑行"
        case .walking: "步行"
        }
    }

    var systemImage: String {
        switch self {
        case .driving: "car.fill"
        case .motorcycle: "bolt.car.fill"
        case .cycling: "bicycle"
        case .walking: "figure.walk"
        }
    }

    /// MapKit 实际算路使用的路网类型。
    var mapKitTransport: MKDirectionsTransportType {
        switch self {
        case .driving, .motorcycle: .automobile
        case .cycling, .walking: .walking
        }
    }

    /// 巡航速度（米/秒）。`nil` 表示直接采用 MapKit 给出的预计时间。
    var cruisingSpeedMPS: Double? {
        switch self {
        case .driving: nil
        case .motorcycle: 9.7      // 约 35 km/h，城市主干道巡航
        case .cycling: 5.0         // 约 18 km/h
        case .walking: nil
        }
    }

    /// 路线列表下方的一句话说明，避免把估算当成实测。
    var note: String {
        switch self {
        case .driving: "驾车路线 · 预计时间会随路况变化"
        case .motorcycle: "按驾车路网推算 · 时间按摩托车巡航速度估算"
        case .cycling: "按步行路网推算 · 时间按 18 km/h 估算"
        case .walking: "步行路线 · 按步行速度估算"
        }
    }

    /// 按速度模型重算预计时间；MapKit 的估计作为上限保护，防止极端值。
    func estimatedDuration(distanceM: Double, mapKitSeconds: Double) -> Double {
        guard let speed = cruisingSpeedMPS, distanceM > 0 else { return mapKitSeconds }
        let modelled = distanceM / speed + 45
        return max(30, min(modelled, max(30, mapKitSeconds) * 4.5))
    }
}

/// 当前出行方式的共享状态：路线预览与偏航重算都读这同一份，
/// 保证导航途中重算出来的仍是同一种路网。
final class MotoTravelModeStore: @unchecked Sendable {
    static let shared = MotoTravelModeStore()

    private let lock = NSLock()
    private var stored: MotoTravelMode = .driving

    private init() {}

    var mode: MotoTravelMode {
        get { lock.withLock { stored } }
        set { lock.withLock { stored = newValue } }
    }
}
