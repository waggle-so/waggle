import SwiftUI

/// Whether the reply asks a question the agent must answer. It follows a "?" in the note until the person clicks
/// the chip; after that the click decides, until the reply is sent (`reset`).
struct QuestionChipState: Equatable, Sendable {
    var manual: Bool? = nil

    func isOn(text: String) -> Bool { manual ?? text.contains(where: { $0 == "?" || $0 == "？" }) }
    mutating func toggle(text: String) { manual = !isOn(text: text) }
    mutating func reset() { manual = nil }
}

/// What a prompt bar needs to show the Question chip.
struct QuestionChipConfig {
    var isOn: Bool
    var toggle: () -> Void
}

/// The "Question" pill before Send. The tokens are the Cell W values in the light look (#E6E6E6, #4A4C50, #FDF4DA, #F2B01E, #16181A). Off: line stroke, ink2 text. On: honey soft fill, honey stroke, ink text.
struct QuestionChip: View {
    /// Fixed so the row plan can reserve its room.
    static let width: CGFloat = 82
    static let height: CGFloat = 26

    let isOn: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Text("?").font(.custom(Theme.FontFamily.sans, size: 12).weight(.semibold))
                Text("Question").knockTextStyle(PromptBarStyle.tool)
            }
            .foregroundColor(isOn ? Theme.Colors.ink : Theme.Colors.ink2)
            .lineLimit(1)
            .fixedSize()
            .frame(width: Self.width, height: Self.height)
            .background(Capsule().fill(isOn ? Theme.Colors.honeySoft : Color.clear))
            .overlay(Capsule().strokeBorder(isOn ? Theme.Colors.honey500 : Theme.Colors.line, lineWidth: 1))
            .contentShape(Capsule())
        }
        .buttonStyle(.pressable).pointerCursor()
        .help("Waggle asks the agent to answer it")
        .accessibilityLabel("Mark as a question")
        .accessibilityValue(isOn ? "on" : "off")
        .accessibilityAddTraits(.isButton)
    }
}
