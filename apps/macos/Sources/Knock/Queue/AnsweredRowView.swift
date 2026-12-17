import SwiftUI

/// A compact row in the queue's "Answered" group (HAIL-64): a small still
/// grid, the title, "you → <answer>" and the age on the right. The title
/// truncates before the age does.
struct AnsweredRowView: View {
    let item: Case
    /// "9m ago", "1d ago".
    let ageLabel: String
    let ageTooltip: String?
    let isSelected: Bool
    let onDismiss: () -> Void

    private var greyed: Bool { ClosedCaseDisplay.isGreyed(item) }
    private var closed: Bool { ClosedCaseDisplay.pill(for: item) != nil }

    var body: some View {
        // Mockup B `.row.done`: the green dot, the title in 500 ink2 (two lines at most), then the meta line in
        // quiet 12: "you → B · 16m" (the answer, then the age, which was on the right before).
        HStack(alignment: .firstTextBaseline, spacing: closed ? 10 : Theme.AskDoc.Chrome.rowGap) {
            RowDot(color: greyed ? ClosedPalette.dotGrey : Theme.Colors.ok, pulses: false)
                .frame(width: closed ? 8 : nil)
                .sidebarDotOnBaseline()
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Theme.AskDoc.Chrome.rowMetaGap) {
                Text(item.rowTitle)
                    .knockTextStyle(Theme.AskDoc.Chrome.rowTitleDone)
                    .foregroundColor(greyed ? Theme.Colors.ink3 : (closed ? Theme.Colors.ink : Theme.Colors.ink2))
                    .lineLimit(2)
                    .truncationMode(.tail)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(metaLine)
                    .knockTextStyle(Theme.AskDoc.Chrome.rowMeta)
                    .foregroundColor(closed ? Theme.Colors.ink3 : Theme.AskDoc.Colors.quiet)
                    .lineLimit(1)
                    .truncationMode(.middle)
                    .help(optional: ageTooltip)
                // A case closed in the chat, or overtaken, carries a pill under the meta. No alert, no badge.
                if let pill = ClosedCaseDisplay.pill(for: item) { ClosedCasePill(pill: pill).padding(.top, 1) }
            }
        }
        .padding(Theme.AskDoc.Chrome.rowInset)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isSelected ? Theme.AskDoc.Chrome.selectedFill : Color.clear)
        .overlay(alignment: .leading) {
            if isSelected {
                Rectangle().fill(Theme.AskDoc.Chrome.selectedBar).frame(width: Theme.AskDoc.Chrome.selectedBarWidth)
            }
        }
        .contextMenu {
            Button("Dismiss", action: onDismiss)
        }
    }

    /// "you → B · 16m": the answer line and the age, the age alone when there is no answer line.
    private var metaLine: String {
        [item.answeredSummaryLine, ageLabel.isEmpty ? nil : ageLabel].compactMap { $0 }.joined(separator: " · ")
    }
}

extension View {
    /// `.help(_:)` with no tooltip at all when `text` is `nil`.
    @ViewBuilder
    func help(optional text: String?) -> some View {
        if let text {
            self.help(text)
        } else {
            self
        }
    }
}
