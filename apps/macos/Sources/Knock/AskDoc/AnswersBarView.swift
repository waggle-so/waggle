import SwiftUI

/// The bottom bar of an ask with several decisions (WAG-435): the note field, "Take N as recommended" and "Send N
/// decisions". A note with no answer sends as "Send feedback" (WAG-285). It never shows the options: each row of the
/// list holds its own.
struct AnswersBarView: View {
    @Binding var doc: QuestionsDocModel
    @ObservedObject var sendFlow: SendFlowController
    @ObservedObject var deliveryState: DeliveryStateViewModel
    /// "Change answer" is open: the bar sends through `reply.replace`, and the label says so.
    var isChanging = false
    @State private var isNoteFocused = false

    var body: some View {
        let _ = EvidenceLayoutLog.bump("body.answersBar")
        VStack(spacing: 0) {
            if deliveryState.state == .idle {
                ObservedFiles(files: sendFlow.composer.files) { _ in
                    // Observes the composer too, so "Ask for…" shows on while its panel is open.
                    AskingForDetail(composer: sendFlow.composer) { _ in promptBar }
                }
            } else {
                if let line = RequestStatus.localLine(deliveryState.state, item: sendFlow.composer.knockCase) {
                    RequestStatusLineView(line: line, onAction: { if $0 == .retry { Task { await sendFlow.retryDelivery() } } })
                        .padding(14)
                }
            }
        }
        .boundedIdealWidth()
        // The answer area (mockup `.ans`): one plain 1 pt `line` on top, no shadow.
        .background(Theme.Colors.win)
        .overlay(Rectangle().fill(Theme.Colors.line).frame(height: 1), alignment: .top)
        .onAppear {
            // Evidence only (WAG-330): `KNOCK_EVIDENCE_DRAFT_TEXT=<text>` fills the note, so a capture shows "Ask".
            if let text = ProcessInfo.processInfo.environment["KNOCK_EVIDENCE_DRAFT_TEXT"], !text.isEmpty {
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { if doc.note.isEmpty { doc.note = text } }
            }
            // Evidence only (WAG-435): `KNOCK_EVIDENCE_OPEN_AFTER=<row>,<delay s>` opens a row after the page loaded, as a click does.
            if let raw = ProcessInfo.processInfo.environment["KNOCK_EVIDENCE_OPEN_AFTER"] {
                let parts = raw.split(separator: ",").map(String.init)
                if let row = parts.first.flatMap(Int.init), row >= 1, row <= doc.questions.count {
                    let delay = parts.dropFirst().first.flatMap(Double.init) ?? 3
                    let id = doc.questions[row - 1].id
                    DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                        if let question = doc.questions.first(where: { $0.id == id }), !doc.isOpen(question) { doc.toggleOpen(question) }
                    }
                }
            }
            EvidenceWindowSnapshot.scheduleIfRequested(delay: 5)
        }
        .background { if !doc.isLocked { listShortcuts } }
    }

    /// The keys of the list, on the open row (WAG-435). Cmd-Return sends as before; Cmd-D and the digits pick in the
    /// open row and send nothing.
    private var listShortcuts: some View {
        DockShortcutsView(
            isAskingForDetail: sendFlow.composer.isAskingForDetail, isTextFocused: isNoteFocused,
            returnActs: false,
            onAccept: { if doc.isList { doc.acceptRecommendation() } },
            onSend: { if canSend { send() } },
            onPick: { if doc.isList { doc.pick(position: $0) } },
            onReturn: {},
            onAskForDetail: { if doc.showsAskForDetail { sendFlow.composer.beginAskingForDetail() } })
    }

    /// The shared prompt bar (WAG-305): "+" attach, the note, "Take N as recommended" and the primary button. The
    /// button sends when every row is decided; before that it says how many are left.
    private var promptBar: some View {
        let comments = sendFlow.pinnedCommentCount
        return PromptBarCore(
            text: $doc.note,
            placeholder: PromptBarLogic.placeholder(.steps),
            quietLabels: PromptBarLogic.answersQuietLabels(doc: doc, comments: comments),
            borderedLabels: Set(PromptBarLogic.answersQuietLabels(doc: doc, comments: comments)),
            pillLabels: PromptBarLogic.answersPillLabels(doc: doc, comments: comments),
            canSend: canSend,
            keepsArrow: comments > 0,
            onQuiet: { label in
                if label == doc.takeLabel { doc.takeRecommended() }
            },
            onSend: { send() },
            files: sendFlow.composer.files,
            askFor: doc.showsAskForDetail ? askForButton : nil,
            isFocused: $isNoteFocused)
    }

    /// "Ask for…" at the left of the send row (C5): opens the panel in the step's place, or closes it.
    private var askForButton: PromptBarCore.AskForButton {
        let composer = sendFlow.composer
        return .init(isOpen: composer.isAskingForDetail, toggle: {
            if composer.isAskingForDetail { composer.cancelAskingForDetail() } else { composer.beginAskingForDetail(fromDots: true) }
        })
    }

    private var canSend: Bool { doc.canSend(comments: sendFlow.pinnedCommentCount, hasFiles: sendFlow.composer.hasFiles) }

    private func send() {
        guard canSend else { return }
        let message = doc.message
        if doc.usesItems, !doc.sendsAnswers, message != nil || doc.isDiscussing {
            // Keep talking: the note, with the answers, leans and rule-outs given so far (WAG-330).
            sendFlow.sendItemDiscuss(
                leaning: doc.leaningIds, ruledOut: doc.ruledOutIds, message: message, itemAnswers: doc.itemAnswers())
        } else if doc.sendsDiscuss {
            sendFlow.sendItemDiscuss(leaning: doc.leaningIds, ruledOut: doc.ruledOutIds, message: message)
        } else if !doc.sendsAnswers {
            // Pinned comments alone go with a fixed message, so the daemon always has one (WAG-287). So do files alone.
            sendFlow.sendFeedback(
                message: message ?? (sendFlow.pinnedCommentCount > 0
                    ? QuestionsDocModel.commentsOnlyMessage : QuestionsDocModel.filesOnlyMessage))
        } else if doc.usesItems {
            sendFlow.sendItemAnswers(doc.itemAnswers(), message: message)
        } else {
            sendFlow.sendAnswers(doc.answers(), message: message)
        }
        doc.markSent()
    }
}

/// Re-draws its content when the files of the next reply change (WAG-345): `sendFlow.composer.files` is two
/// objects down, so the bar cannot observe it through `sendFlow`.
private struct ObservedFiles<Content: View>: View {
    @ObservedObject var files: ComposerAttachments
    @ViewBuilder let content: (ComposerAttachments) -> Content

    var body: some View { content(files) }
}

/// Re-draws its content when the composer starts or stops asking for more detail: the bar observes `sendFlow`,
/// one object above the composer.
private struct AskingForDetail<Content: View>: View {
    @ObservedObject var composer: ComposerViewModel
    @ViewBuilder let content: (Bool) -> Content

    var body: some View { content(composer.isAskingForDetail) }
}
