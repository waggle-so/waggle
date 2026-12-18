import Foundation
import Testing
@testable import Knock

/// WAG-436: a decision says if it still stands. The daemon decides; the app decodes, filters and says it.
@MainActor
struct WAG436Tests {
    private var utc: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }

    private func ref(_ id: String, _ title: String, _ at: String) -> DecisionRef {
        DecisionRef(caseId: id, title: title, decidedAt: at)
    }

    @Test func decodesStandingFromCaseDetailFields() throws {
        let json = """
        {"state":"replaced","decided_at":"2026-11-08T10:00:00.000Z",
         "replaced_by":{"case_id":"c3","title":"Three?","decided_at":"2026-12-11T09:00:00.000Z"},
         "replaced":null,
         "history":[{"case_id":"c1","title":"One?","decided_at":"2026-11-08T10:00:00.000Z"},
                    {"case_id":"c3","title":"Three?","decided_at":"2026-12-11T09:00:00.000Z"}]}
        """
        let standing = try JSONDecoder().decode(Standing.self, from: Data(json.utf8))
        #expect(standing.state == .replaced)
        #expect(standing.replacedBy?.caseId == "c3")
        #expect(standing.history.map(\.caseId) == ["c1", "c3"])
    }

    @Test func aLogRecordFromAnOlderDaemonStandsWithNoChain() throws {
        let json = """
        {"case_id":"c1","question":"Q?","decided_at":"2026-12-11T09:00:00.000Z","pick":"A","why":"w","option_count":2,"artifact_kind":null}
        """
        let record = try JSONDecoder().decode(ProjectDecision.self, from: Data(json.utf8))
        #expect(record.standing == .stands && record.replacedBy == nil && record.earlier.isEmpty)
    }

    @Test func aLogRecordCarriesTheDaemonsMark() throws {
        let json = """
        {"case_id":"c1","question":"Q?","decided_at":"2026-11-08T09:00:00.000Z","pick":"A","why":"w","option_count":2,"artifact_kind":null,
         "standing":"replaced","replaced_by":{"case_id":"c2","title":"New?","decided_at":"2026-12-11T09:00:00.000Z"},"earlier":[]}
        """
        let record = try JSONDecoder().decode(ProjectDecision.self, from: Data(json.utf8))
        #expect(record.standing == .replaced && record.replacedBy?.title == "New?")
    }

    @Test func aCaseReadsRevisits() throws {
        let json = """
        {"id":"c2","task_id":"t","kind":"question","title":"New?","need":"n","why":"w","recommendation":"a","recommendation_why":"w",
         "options":[],"status":"needs_you","has_artifact":false,"created_at":"x","updated_at":"x","revisits_case_id":"c1",
         "follows_case_id":null,"replaces_case_id":null,"withdrawn_at":null,"done_at":null,"dismissed_at":null}
        """
        let item = try JSONDecoder().decode(Case.self, from: Data(json.utf8))
        #expect(item.revisitsCaseId == "c1")
    }

    @Test func theWordsOfTheMark() {
        let uk = Locale(identifier: "en_GB"), us = Locale(identifier: "en_US")
        let stands = Standing(state: .stands, decidedAt: "2026-12-11T09:00:00Z")
        #expect(StandingCopy.status(stands, calendar: utc, locale: uk) == "Stands since 11 Dec")
        #expect(StandingCopy.status(stands, calendar: utc, locale: us) == "Stands since Dec 11")
        let replaced = Standing(state: .replaced, decidedAt: "2026-11-08T09:00:00Z", replacedBy: ref("c3", "Three?", "2026-12-11T09:00:00Z"))
        #expect(StandingCopy.status(replaced, calendar: utc, locale: uk) == "Replaced on 11 Dec")
        #expect(StandingCopy.mark(.stands) == "Stands" && StandingCopy.mark(.replaced) == "Replaced")
        #expect(StandingCopy.replacedLine("Old?") == "This replaced Old?")
        #expect(StandingCopy.earlierCount(1) == "1 earlier decision" && StandingCopy.earlierCount(3) == "3 earlier decisions")
        #expect(ProjectPageLogic.earlierToggle(count: 1, open: false) == "1 earlier decision · Show")
    }

    @Test func theLogShowsWhatStandsUnlessYouAskForEverything() {
        let a = ProjectDecision(caseId: "a", question: "A?", decidedAt: "x", pick: "p", why: "", optionCount: 2, artifactKind: nil)
        let b = ProjectDecision(
            caseId: "b", question: "B?", decidedAt: "x", pick: "p", why: "", optionCount: 2, artifactKind: nil,
            standing: .replaced, replacedBy: ref("a", "A?", "x"))
        #expect(ProjectPageLogic.visible([a, b], showAll: false).map(\.caseId) == ["a"])
        #expect(ProjectPageLogic.visible([a, b], showAll: true).map(\.caseId) == ["a", "b"])
    }

    @Test func fullSizeScrollsTheOpenRowIntoView() {
        let items = (0..<4).map { Item(id: "i\($0)", question: "Q\($0)?", options: [Option(id: "a", label: "A"), Option(id: "b", label: "B")], recommendation: ["a"], recommendationWhy: "w") }
        let request = Case(
            id: "c1", taskId: "t", kind: .question, title: "Four", need: "n", why: "w", recommendation: "", recommendationWhy: "",
            options: [], status: .needsYou, hasArtifact: false, createdAt: "2026-12-18T10:00:00Z", updatedAt: "2026-12-18T10:00:00Z", items: items)
        var doc = QuestionsDocModel(request: request)
        if let open = doc.openQuestion, open.id != "i3" { doc.toggleOpen(doc.questions[3]) }
        #expect(DecisionListView.rowToShowOnAppear(doc) == "decision-row-i3")
        doc.toggleOpen(doc.questions[3])
        #expect(DecisionListView.rowToShowOnAppear(doc) == nil)
    }

    // MARK: Round 2: many decisions, the pick as main text

    @Test func aRefCarriesThePickAndTheQuestionIsTheSmallLine() throws {
        let json = """
        {"case_id":"c1","item_id":"layout","title":"Which layout?","pick":"Compact","decided_at":"2026-11-08T10:00:00.000Z"}
        """
        let r = try JSONDecoder().decode(DecisionRef.self, from: Data(json.utf8))
        #expect(r.mainText == "Compact" && r.smallLine == "Which layout?" && r.id == "c1#layout")
        let old = DecisionRef(caseId: "c1", title: "Old?", decidedAt: "x")
        #expect(old.mainText == "Old?" && old.smallLine == nil && old.id == "c1")
        let same = DecisionRef(caseId: "c1", title: "Compact", pick: "Compact", decidedAt: "x")
        #expect(same.smallLine == nil)
    }

    @Test func eachDecisionOfAnAskIsOneLogRowWithAnUniqueId() throws {
        let json = """
        {"items":[
          {"id":"c1#a","case_id":"c1","item_id":"a","ask_title":"Ask","question":"QA?","decided_at":"2026-12-11T09:00:00.000Z","pick":"A","why":"","option_count":2,"artifact_kind":null},
          {"id":"c1#b","case_id":"c1","item_id":"b","ask_title":"Ask","question":"QB?","decided_at":"2026-12-11T09:00:00.000Z","pick":"B","why":"","option_count":2,"artifact_kind":null}],"total":2}
        """
        struct Result: Decodable { let items: [ProjectDecision]; let total: Int }
        let result = try JSONDecoder().decode(Result.self, from: Data(json.utf8))
        #expect(Set(result.items.map(\.id)).count == 2)
        #expect(result.items.map(\.itemId) == ["a", "b"])
        #expect(result.items.allSatisfy { $0.caseId == "c1" })
    }

    @Test func aCaseDetailReadsTheStateOfEachDecision() throws {
        let json = """
        {"layout":{"state":"replaced","pick":"Compact","note":"Dense","decided_at":"2026-11-08T09:00:00Z",
                   "replaced_by":{"case_id":"c2","title":"Again?","pick":"Detailed","decided_at":"2026-12-11T09:00:00Z"},"replaced":null,"history":[]},
         "tags":{"state":"stands","pick":"Bug","note":"  ","decided_at":"2026-11-08T09:00:00Z","replaced_by":null,"replaced":null,"history":[]}}
        """
        let map = try JSONDecoder().decode([String: Standing].self, from: Data(json.utf8))
        #expect(map["layout"]?.state == .replaced && map["layout"]?.note == "Dense" && map["layout"]?.replacedBy?.mainText == "Detailed")
        #expect(map["tags"]?.state == .stands && map["tags"]?.note == nil)
    }

    @Test func theLogShowsTheQuestionAsTheSmallLineOnlyWhenItDiffersFromThePick() {
        #expect(ProjectPageLogic.smallQuestion(question: "Which layout?", pick: "Compact") == "Which layout?")
        #expect(ProjectPageLogic.smallQuestion(question: "Compact", pick: "Compact") == nil)
        #expect(ProjectPageLogic.smallQuestion(question: " ", pick: "Compact") == nil)
    }

    @Test func theWordsOfTheCardAndTheRowMark() {
        #expect(StandingCopy.youWrote == "You wrote")
        #expect(StandingCopy.byLine("Compact") == "By Compact")
        #expect(StandingCopy.byLineShort("Compact", on: "11 Dec") == "By Compact on 11 Dec")
    }
}
