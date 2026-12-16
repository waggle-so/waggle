import Foundation
import Testing

@testable import Knock

@MainActor
struct YourQuestionsTests {
    static func fixture(replyId: String, answer: String?, askedAt: String = "2026-12-16T10:00:00.000Z") -> ReplyQuestion {
        ReplyQuestion(
            caseId: "case-\(replyId)", caseTitle: "Pick the launch cadence", replyId: replyId,
            note: "Why Tuesday and not Monday?", askedAt: askedAt, answer: answer,
            answeredAt: answer == nil ? nil : "2026-12-16T11:00:00.000Z")
    }

    @Test func splitsWaitingAndAnswered() {
        let qs = [Self.fixture(replyId: "a", answer: "Yes"), Self.fixture(replyId: "b", answer: nil)]
        let s = YourQuestionsSections(questions: qs)
        #expect(s.waiting.map(\.replyId) == ["b"])
        #expect(s.answered.map(\.replyId) == ["a"])
    }

    @Test func eachSectionIsNewestFirst() {
        let qs = [
            Self.fixture(replyId: "old", answer: nil, askedAt: "2026-12-15T10:00:00.000Z"),
            Self.fixture(replyId: "new", answer: nil, askedAt: "2026-12-16T10:00:00.000Z"),
            Self.fixture(replyId: "oldA", answer: "x", askedAt: "2026-12-14T10:00:00.000Z"),
            Self.fixture(replyId: "newA", answer: "y", askedAt: "2026-12-16T09:00:00.000Z"),
        ]
        let s = YourQuestionsSections(questions: qs)
        #expect(s.waiting.map(\.replyId) == ["new", "old"])
        #expect(s.answered.map(\.replyId) == ["newA", "oldA"])
    }

    @Test func answerLineIsFirstLinePlain() {
        #expect(YourQuestionsSections.answerLine("**Yes.** See `x`.\nSecond line") == "Yes. See x.")
    }
}
