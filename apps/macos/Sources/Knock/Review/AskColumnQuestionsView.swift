import SwiftUI

/// The questions branch of the workspace's ask column (WAG-305, audit F2; WAG-435): the same list of decisions as the
/// case pane, driven by the same `AskDocController` and `QuestionsDocModel`. The stage beside the column already
/// follows the open row, so the rows show no artifact of their own here. The dock below (`AskColumnQuestionsDock`)
/// keeps the note, "Take N as recommended" and Send.
struct AskColumnQuestionsBody: View {
    let knockCase: Case
    @ObservedObject var askDoc: AskDocController
    let sendFlow: SendFlowController
    var standings: [String: Standing] = [:]
    var onOpenCase: (String) -> Void = { _ in }
    @StateObject private var rowArtifacts = RowArtifactsModel()

    var body: some View {
        if let doc = askDoc.doc {
            let binding = Binding(get: { askDoc.doc ?? doc }, set: { askDoc.doc = $0 })
            if doc.isList {
                DecisionListView(
                    doc: binding, composer: sendFlow.composer, rowArtifacts: rowArtifacts, caseTitle: knockCase.title,
                    standings: standings, onOpenCase: onOpenCase,
                    onAskForDetail: { sendFlow.askForMoreDetail(about: $0) },
                    onAskForDetailFormat: { sendFlow.askForMoreDetail(format: $0, about: $1) })
                    .onChange(of: doc.openIndex) { _, open in
                        if open == nil, sendFlow.composer.isAskingForDetail { sendFlow.composer.cancelAskingForDetail() }
                    }
            } else {
                ForEach(doc.questions) { question in
                    QuestionSectionView(
                        question: question, doc: binding, cards: [], selectedCardId: nil,
                        lastTarget: { askDoc.lastTarget(fullSize: $0) }, onOpen: { _, _ in })
                }
            }
        }
    }
}

/// The dock of that branch: the shared list bar, which sends the same answers as the case pane.
struct AskColumnQuestionsDock: View {
    @ObservedObject var askDoc: AskDocController
    @ObservedObject var sendFlow: SendFlowController
    let columnHeight: CGFloat

    var body: some View {
        if let doc = askDoc.doc {
            AnswersBarView(
                doc: Binding(get: { askDoc.doc ?? doc }, set: { askDoc.doc = $0 }),
                sendFlow: sendFlow, deliveryState: sendFlow.deliveryState, isChanging: sendFlow.isEditingLockedAnswer)
        }
    }
}
