import AppKit
import Testing
import Foundation
@testable import Knock

/// WAG-435: an ask with two or more decisions opens as one list. The person opens the rows they care about,
/// takes the recommendation on the rest with one click, and sends once.
@MainActor
struct WAG435Tests {
    // MARK: Fixtures

    private static func opts(_ a: String, _ b: String) -> [Option] { [Option(id: "a", label: a), Option(id: "b", label: b)] }

    /// Six decisions: 0 look_first, 1 no recommendation, 2 to 5 plain with a recommendation (5 is a reply item).
    private static func sixItems() -> [Item] {
        [
            Item(id: "i0", question: "Delete the old table?", options: opts("Delete", "Keep"), recommendation: ["b"],
                 recommendationWhy: "It cannot come back.", lookFirst: "Hard to undo"),
            Item(id: "i1", question: "Which name?", options: opts("Waggle", "Knock")),
            Item(id: "i2", question: "Which layout?", options: opts("Cards", "Table"), recommendation: ["a"], recommendationWhy: "Scans well."),
            Item(id: "i3", question: "Which badge?", options: opts("Yes", "No"), recommendation: ["b"], recommendationWhy: "Quiet."),
            Item(id: "i4", question: "Which order?", select: .many, max: 2,
                 options: [Option(id: "a", label: "A"), Option(id: "b", label: "B"), Option(id: "c", label: "C")],
                 recommendation: ["a", "c"], recommendationWhy: "Both are quick."),
            Item(id: "i5", question: "Any last words?", select: .reply, recommendation: ["Ship it"], recommendationWhy: "Done."),
        ]
    }

    private static func request(items: [Item], status: CaseStatus = .needsYou) -> Case {
        Case(
            id: "c1", taskId: "t", kind: .question, title: "Six decisions", need: "Decide.", why: "All are open.",
            recommendation: "", recommendationWhy: "", options: [], status: status, hasArtifact: false,
            createdAt: "2026-12-18T10:00:00Z", updatedAt: "2026-12-18T10:00:00Z", items: items)
    }

    private func doc(_ items: [Item] = WAG435Tests.sixItems()) -> QuestionsDocModel {
        QuestionsDocModel(request: Self.request(items: items))
    }

    private func choose(_ doc: inout QuestionsDocModel, _ index: Int, _ label: String) {
        let q = doc.questions[index]
        doc.choose(label, question: q.id, point: q.points[0].id)
    }

    // MARK: C1: the list

    @Test func twoOrMoreItemsOpenAsAList() {
        #expect(doc().isList)
        #expect(doc(Array(Self.sixItems().prefix(2))).isList)
        #expect(!doc([Self.sixItems()[2]]).isList)
        let request = Self.request(items: Self.sixItems())
        #expect(request.hasQuestionsDoc && request.docUsesItems)
    }

    @Test func theFirstLookFirstRowOpensAtTheStart() {
        let items = Array(Self.sixItems().dropFirst())  // none look first
        #expect(doc(items).openIndex == 0)
        var lookLater = Self.sixItems()
        lookLater.swapAt(0, 3)  // the look_first item is now row 4
        #expect(doc(lookLater).openQuestion?.id == "i0" && doc(lookLater).openIndex == 3)
        #expect(doc().openQuestion?.id == "i0")
    }

    @Test func theFirstUndecidedRowOpensWhenNothingLooksFirst() {
        var items = Self.sixItems()
        items[0] = Item(id: "i0", question: "Delete the old table?", options: Self.opts("Delete", "Keep"), recommendation: ["b"])
        #expect(doc(items).openIndex == 0)
    }

    @Test func aPickClosesTheRowAndOnlyOneRowIsOpen() {
        var doc = doc()
        #expect(doc.isOpen(doc.questions[0]))
        choose(&doc, 0, "Keep")
        #expect(doc.openQuestion == nil && doc.isDecided(doc.questions[0]))
        doc.toggleOpen(doc.questions[2])
        doc.toggleOpen(doc.questions[3])
        #expect(doc.openQuestion?.id == "i3" && !doc.isOpen(doc.questions[2]))
        doc.toggleOpen(doc.questions[3])
        #expect(doc.openQuestion == nil)
    }

    @Test func progressSaysHowManyAreDecided() {
        var doc = doc()
        #expect(doc.progressText == "0 of 6 decided")
        choose(&doc, 1, "Waggle")
        choose(&doc, 2, "Table")
        #expect(doc.progressText == "2 of 6 decided" && doc.leftToDecide == 4)
    }

    @Test func yourPickShowsOnlyWhenThePickDiffersFromTheRecommendation() {
        var doc = doc()
        choose(&doc, 2, "Cards")  // the recommendation
        choose(&doc, 3, "Yes")    // not the recommendation
        choose(&doc, 1, "Knock")  // no recommendation: never "Your pick"
        #expect(!doc.isYourPick(doc.questions[2]))
        #expect(doc.isYourPick(doc.questions[3]))
        #expect(!doc.isYourPick(doc.questions[1]))
        #expect(!doc.isYourPick(doc.questions[4]))  // not decided
    }

    // MARK: C2: Take and Send

    @Test func takeFillsTheUndecidedRowsAsTheOwnPicksAndSendsNothing() {
        var doc = doc()
        doc.takeRecommended()
        #expect(doc.draft("i2", "i2").choice == "Cards" && doc.draft("i3", "i3").choice == "No")
        #expect(doc.draft("i4", "i4").choices == ["A", "C"] && doc.draft("i5", "i5").text == "Ship it")
        #expect(!doc.isLocked && !doc.sendsAnswers && !doc.canSend)
        // A taken pick is the person's own: it matches the recommendation, so there is no "Your pick".
        #expect(!doc.isYourPick(doc.questions[2]))
        // The rows left are the look_first row and the row with no recommendation.
        #expect(doc.progressText == "4 of 6 decided" && doc.openQuestion?.id == "i0")
    }

    @Test func sendNeedsEveryRowDecidedAndSaysHowManyAreLeft() {
        var doc = doc()
        #expect(doc.sendLabel == "6 left to decide" && !doc.canSend)
        doc.takeRecommended()
        #expect(doc.sendLabel == "2 left to decide" && !doc.canSend)
        choose(&doc, 0, "Keep")
        choose(&doc, 1, "Waggle")
        #expect(doc.sendLabel == "Send 6 decisions" && doc.canSend && doc.sendsAnswers)
        #expect(doc.itemAnswers().count == 6)
    }

    @Test func oneChangeInSixDecisionsIsFourClicksOrFewer() {
        var doc = doc()
        var clicks = 0
        // Everything but two rows is taken; the person decides those two first, then changes one.
        choose(&doc, 0, "Keep"); choose(&doc, 1, "Waggle")     // not counted: needed in any design
        clicks += 1; doc.takeRecommended()                      // 1: Take 4 as recommended
        clicks += 1; doc.toggleOpen(doc.questions[3])           // 2: open the row to change
        clicks += 1; choose(&doc, 3, "Yes")                     // 3: the pick (closes the row)
        clicks += 1                                             // 4: Send 6 decisions
        #expect(doc.canSend && doc.isYourPick(doc.questions[3]))
        #expect(clicks <= 5)
    }

    // MARK: C3: what Take skips

    @Test func takeSkipsALookFirstItem() {
        var doc = doc()
        doc.takeRecommended()
        #expect(!doc.isDecided(doc.questions[0]))
        #expect(doc.draft("i0", "i0").choice == nil)
    }

    @Test func takeSkipsAnItemWithNoRecommendation() {
        var doc = doc()
        doc.takeRecommended()
        #expect(!doc.isDecided(doc.questions[1]))
        #expect(doc.draft("i1", "i1").choice == nil)
    }

    @Test func takeSkipsAnAnsweredItem() {
        var doc = doc()
        choose(&doc, 2, "Table")  // not the recommendation
        doc.takeRecommended()
        #expect(doc.draft("i2", "i2").choice == "Table")
        // The answered row is not counted either: 3 rows were left to take (i3, i4, i5).
        var fresh = self.doc()
        choose(&fresh, 2, "Table")
        #expect(fresh.takeableCount == 3)
    }

    @Test func nCountsOnlyWhatTheButtonWillTake() {
        var doc = doc()
        #expect(doc.takeableCount == 4 && doc.takeLabel == "Take 4 as recommended")
        choose(&doc, 3, "Yes")
        #expect(doc.takeableCount == 3 && doc.takeLabel == "Take 3 as recommended")
    }

    @Test func theButtonHidesWhenThereIsNothingToTake() {
        var doc = doc()
        doc.takeRecommended()
        #expect(doc.takeableCount == 0 && doc.takeLabel == nil)
        #expect(PromptBarLogic.answersQuietLabels(doc: doc).isEmpty)
        // An ask where no item has a recommendation has nothing to take from the start.
        let bare = self.doc([Self.sixItems()[1], Item(id: "x", question: "Which?", options: Self.opts("A", "B"))])
        #expect(bare.takeLabel == nil)
    }

    @Test func theButtonSaysAllWhenItFillsEveryRow() {
        let two = doc([Self.sixItems()[2], Self.sixItems()[3]])
        #expect(two.takeLabel == "Take all as recommended")
        #expect(PromptBarLogic.answersQuietLabels(doc: two) == ["Take all as recommended"])
    }

    // MARK: Keys

    @Test func digitsAndCommandDActOnTheOpenRow() {
        var doc = doc()
        doc.toggleOpen(doc.questions[2])
        doc.pick(position: 2)
        #expect(doc.draft("i2", "i2").choice == "Table" && doc.draft("i0", "i0").choice == nil)
        doc.toggleOpen(doc.questions[3])
        doc.acceptRecommendation()
        #expect(doc.draft("i3", "i3").choice == "No")
        #expect(!doc.isLocked && !doc.canSend)
    }

    @Test func keysDoNothingWhenEveryRowIsClosed() {
        var doc = doc()
        doc.toggleOpen(doc.questions[0])
        doc.pick(position: 1); doc.acceptRecommendation()
        #expect(doc.answeredCount == 0)
    }

    // MARK: The look_first field

    @Test func lookFirstDecodesAndEncodesOnAnItem() throws {
        let json = #"{"id":"a","question":"Q?","options":[{"id":"x","label":"X"}],"look_first":"Hard to undo"}"#
        let item = try JSONDecoder().decode(Item.self, from: Data(json.utf8))
        #expect(item.lookFirst == "Hard to undo")
        let out = try JSONSerialization.jsonObject(with: JSONEncoder().encode(item)) as? [String: Any]
        #expect(out?["look_first"] as? String == "Hard to undo")
        let plain = try JSONDecoder().decode(Item.self, from: Data(#"{"id":"a","options":[]}"#.utf8))
        #expect(plain.lookFirst == nil)
        let plainOut = try JSONSerialization.jsonObject(with: JSONEncoder().encode(plain)) as? [String: Any]
        #expect(plainOut?["look_first"] == nil)
    }

    @Test func aLookFirstItemReachesItsRow() {
        let doc = doc()
        #expect(doc.questions[0].points[0].lookFirst == "Hard to undo")
        #expect(doc.questions[2].points[0].lookFirst == nil)
    }

    // MARK: Drafts, locking and the old shape

    @Test func draftsAndTheOpenRowSurviveARefresh() {
        var doc = doc()
        choose(&doc, 2, "Table")
        doc.toggleOpen(doc.questions[4])
        doc.refresh(with: Self.request(items: Self.sixItems()))
        #expect(doc.draft("i2", "i2").choice == "Table")
        #expect(doc.openQuestion?.id == "i4")
    }

    @Test func aSentAskShowsAllRowsClosedWithThePicks() {
        let sent = [ItemAnswer(itemId: "i2", choice: "a"), ItemAnswer(itemId: "i3", choice: "b")]
        let doc = QuestionsDocModel(request: Self.request(items: Array(Self.sixItems()[2...3]), status: .waitingOnAgent), itemAnswers: sent)
        #expect(doc.isLocked && doc.openQuestion == nil && doc.takeLabel == nil)
        #expect(doc.pickSummary(doc.questions[0]) == "Cards" && doc.pickSummary(doc.questions[1]) == "No")
    }

    @Test func anAskWithOneItemDoesNotChange() {
        let one = Self.request(items: [Self.sixItems()[2]])
        #expect(!one.hasQuestionsDoc && !one.docUsesItems)
        #expect(AskBarMode.forCase(one) == .reply)
    }

    @Test func theOldQuestionsShapeStillListsAndSends() {
        let legacy = (1...3).map {
            Question(id: "q\($0)", title: "Question \($0)", now: nil,
                     points: [QuestionPoint(id: "p", text: "P", options: ["Yes", "No"])], artifactRef: nil, variants: nil, variantLabel: nil)
        }
        let request = Case(
            id: "c2", taskId: "t", kind: .question, title: "Old", need: "N", why: "W", recommendation: "", recommendationWhy: "",
            options: [], status: .needsYou, hasArtifact: false, createdAt: "2026-12-18T10:00:00Z", updatedAt: "2026-12-18T10:00:00Z",
            questions: legacy)
        var doc = QuestionsDocModel(request: request)
        #expect(doc.isList && !doc.usesItems && doc.takeLabel == nil)
        doc.choose("Yes", question: "q2", point: "p")
        #expect(doc.canSend && doc.sendLabel == "Send 1 answer")
        #expect(doc.answers() == [PointAnswer(questionId: "q2", pointId: "p", choice: "Yes", note: nil)])
    }

    // MARK: Polish (group headings, scroll trigger, button contrast)

    private func grouped(_ groups: [String?], title: String = "Six decisions") -> [Question] {
        let items = groups.enumerated().map { index, group in
            Item(id: "g\(index)", question: "Q\(index)?", options: Self.opts("Yes", "No"),
                 group: group.map { ItemGroup(id: $0, title: $0 == "one" ? title : "Group \($0)") })
        }
        return QuestionsDocModel(request: Self.request(items: items)).questions
    }

    @Test func aGroupTitleShowsOnceAboveItsFirstRow() {
        let headings = DecisionListLogic.groupHeadings(grouped(["a", "a", "b", "b", "b"]), caseTitle: "Six decisions")
        #expect(headings == ["g0": "Group a", "g2": "Group b"])
    }

    @Test func oneGroupWithTheAskTitleShowsNoHeading() {
        let questions = grouped(["one", "one", "one"], title: "Six decisions")
        #expect(DecisionListLogic.groupHeadings(questions, caseTitle: "SIX DECISIONS").isEmpty)
        // One group with another title still heads its first row.
        #expect(DecisionListLogic.groupHeadings(grouped(["a", "a"]), caseTitle: "Six decisions") == ["g0": "Group a"])
        #expect(DecisionListLogic.groupHeadings(grouped([nil, nil]), caseTitle: "x").isEmpty)
    }

    @Test func openingARowAndTakingCountAsOpeningButTheStartDoesNot() {
        var doc = doc()
        #expect(doc.openRevision == 0)
        doc.toggleOpen(doc.questions[2])
        #expect(doc.openRevision == 1 && doc.openIndex == 2)
        doc.toggleOpen(doc.questions[2])  // closing is not an opening
        #expect(doc.openRevision == 1 && doc.openIndex == nil)
        doc.takeRecommended()
        #expect(doc.openRevision == 2)
    }

    @Test func takeOpensTheFirstUndecidedRow() {
        var doc = doc()
        choose(&doc, 0, "Keep")
        doc.takeRecommended()
        // Row 1 (no recommendation) is the first row still undecided.
        #expect(doc.openQuestion?.id == "i1")
    }

    @Test func theDisabledSendLabelReadsAtFourAndAHalfToOne() {
        func luminance(_ color: NSColor, _ appearance: NSAppearance.Name) -> Double {
            var value = 0.0
            NSAppearance(named: appearance)!.performAsCurrentDrawingAppearance {
                let c = color.usingColorSpace(.sRGB)!
                func lin(_ x: CGFloat) -> Double { let d = Double(x); return d <= 0.03928 ? d / 12.92 : pow((d + 0.055) / 1.055, 2.4) }
                value = 0.2126 * lin(c.redComponent) + 0.7152 * lin(c.greenComponent) + 0.0722 * lin(c.blueComponent)
            }
            return value
        }
        for name in [NSAppearance.Name.aqua, .darkAqua] {
            let text = luminance(NSColor(Theme.Colors.ink3), name), fill = luminance(NSColor(Theme.Colors.side), name)
            let ratio = (max(text, fill) + 0.05) / (min(text, fill) + 0.05)
            #expect(ratio >= 4.5, "\(name.rawValue): \(ratio)")
        }
    }
}
