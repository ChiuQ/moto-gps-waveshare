import SwiftUI
import UIKit

/// iOS 16 兼容层：把工程里用到的 iOS 17 / 16.4 API 换成等价实现。
/// 最低部署版本为 iOS 16.0，所有回退路径都保证 16.0 起可编译、可运行。

// MARK: - 视口高度（替代 containerRelativeFrame(.vertical)）

enum MotoMetrics {
    /// 当前窗口高度减去上下安全区，等价于 iOS 17 `containerRelativeFrame(.vertical)`
    /// 在整屏滚动容器里拿到的长度。
    static var viewportHeight: CGFloat {
        let window = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
            .first { $0.isKeyWindow }
        // UIScreen.main 在 iOS 16 起标记废弃，这里仅作为兜底，不会触发运行时问题。
        let height = window?.bounds.height ?? UIScreen.main.bounds.height
        let insets = window?.safeAreaInsets ?? .zero
        return max(320, height - insets.top - insets.bottom)
    }
}

// MARK: - 触感反馈（替代 iOS 17 sensoryFeedback）

enum MotoHaptic {
    case selection
    case impactMedium

    func play() {
        switch self {
        case .selection:
            UISelectionFeedbackGenerator().selectionChanged()
        case .impactMedium:
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        }
    }
}

// MARK: - 动画预设（替代 iOS 17 .snappy / .smooth）

extension Animation {
    /// iOS 17 `.snappy(duration:)` 在 16 上的回退：同响应时长的弹簧。
    static func motoSnappy(duration: Double) -> Animation {
        if #available(iOS 17.0, *) {
            return .snappy(duration: duration)
        }
        return .spring(response: duration, dampingFraction: 0.86)
    }

    /// iOS 17 `.smooth(duration:)` 在 16 上的回退。
    static func motoSmooth(duration: Double) -> Animation {
        if #available(iOS 17.0, *) {
            return .smooth(duration: duration)
        }
        return .easeInOut(duration: duration)
    }
}

// MARK: - View 扩展

extension View {
    /// `presentationBackground` 仅在 iOS 16.4 起可用，更低版本保持系统默认背景。
    @ViewBuilder
    func motoSheetBackground(_ color: Color) -> some View {
        if #available(iOS 16.4, *) {
            self.presentationBackground(color)
        } else {
            self
        }
    }

    /// `sensoryFeedback(_:trigger:)` 的 iOS 16 等价实现。
    func motoSensoryFeedback<V: Equatable>(_ kind: MotoHaptic, trigger: V) -> some View {
        onChange(of: trigger) { _ in kind.play() }
    }
}

// MARK: - 空状态占位（替代 iOS 17 ContentUnavailableView）

struct MotoUnavailableContent: View {
    let title: String
    let systemImage: String
    let message: String

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: systemImage)
                .font(.system(size: 34, weight: .regular))
                .foregroundStyle(.secondary)
            Text(title)
                .font(.headline)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .accessibilityElement(children: .combine)
    }
}
