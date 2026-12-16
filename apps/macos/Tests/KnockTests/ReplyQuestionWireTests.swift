import Testing
import Foundation
@testable import Knock

@Test func decodesAnswerFields() throws {
    let json = #"{"id":"m1","case_id":"c1","role":"agent","text":"Done","created_at":"2026-12-16T10:00:00Z","answer":"Because.","answers_reply_id":"r1"}"#
    let m = try JSONDecoder().decode(Message.self, from: Data(json.utf8))
    #expect(m.answer == "Because.")
    #expect(m.answersReplyId == "r1")
}

@Test func olderDaemonMessageHasNoAnswer() throws {
    let json = #"{"id":"m1","case_id":"c1","role":"agent","text":"Done","created_at":"2026-12-16T10:00:00Z"}"#
    let m = try JSONDecoder().decode(Message.self, from: Data(json.utf8))
    #expect(m.answer == nil)
    #expect(m.answersReplyId == nil)
}

@Test func decodesReplyQuestionFlags() throws {
    let json = #"{"id":"r1","case_id":"c","idempotency_key":"k","comments":[],"captures":[],"state":"queued","created_at":"x","asks_question":true,"answered_at":"y"}"#
    let r = try JSONDecoder().decode(Reply.self, from: Data(json.utf8))
    #expect(r.asksQuestion == true)
    #expect(r.answeredAt == "y")
    let old = #"{"id":"r1","case_id":"c","idempotency_key":"k","comments":[],"captures":[],"state":"queued","created_at":"x"}"#
    let o = try JSONDecoder().decode(Reply.self, from: Data(old.utf8))
    #expect(o.asksQuestion == false)
    #expect(o.answeredAt == nil)
}

@Test func caseAnswerUnreadDefaultsToFalse() {
    let c = Case(
        id: "c", taskId: "t", kind: .question, title: "T", need: "n", why: "w", recommendation: "a",
        recommendationWhy: "r", options: [], status: .needsYou, hasArtifact: false, createdAt: "x", updatedAt: "x")
    #expect(c.answerUnread == false)
    #expect(Case(
        id: "c", taskId: "t", kind: .question, title: "T", need: "n", why: "w", recommendation: "a",
        recommendationWhy: "r", options: [], status: .needsYou, hasArtifact: false, createdAt: "x", updatedAt: "x",
        answerUnread: true).answerUnread == true)
}

@Test func encodesAsksQuestion() throws {
    let p = ReplySubmitParams(
        caseId: "c", idempotencyKey: "k", choice: nil, message: "Why?", comments: [], captures: [],
        intent: .decision, asksQuestion: true)
    let s = String(data: try JSONEncoder().encode(p), encoding: .utf8)!
    #expect(s.contains("\"asks_question\":true"))
}

@Test func leavesAsksQuestionOutWhenNil() throws {
    let p = ReplySubmitParams(
        caseId: "c", idempotencyKey: "k", choice: nil, message: nil, comments: [], captures: [], intent: .decision)
    let s = String(data: try JSONEncoder().encode(p), encoding: .utf8)!
    #expect(!s.contains("asks_question"))
    let r = ReplyReplaceParams(replyId: "r", choice: nil, message: nil, comments: [], captures: [])
    #expect(!String(data: try JSONEncoder().encode(r), encoding: .utf8)!.contains("asks_question"))
    let r2 = ReplyReplaceParams(replyId: "r", choice: nil, message: nil, comments: [], captures: [], asksQuestion: false)
    #expect(String(data: try JSONEncoder().encode(r2), encoding: .utf8)!.contains("\"asks_question\":false"))
}

@Test func decodesQuestionsList() throws {
    let json = #"{"questions":[{"case_id":"c","case_title":"Sync","reply_id":"r","note":"Why?","asked_at":"x","answer":null,"answered_at":null}]}"#
    let r = try JSONDecoder().decode(QuestionsListResult.self, from: Data(json.utf8))
    #expect(r.questions.first?.answer == nil)
    #expect(r.questions.first?.id == "r")
    #expect(r.questions.first?.note == "Why?")
}

@Test func encodesQuestionsListParams() throws {
    let none = String(data: try JSONEncoder().encode(QuestionsListParams(projectId: nil)), encoding: .utf8)!
    #expect(!none.contains("project_id"))
    let some = String(data: try JSONEncoder().encode(QuestionsListParams(projectId: "waggle")), encoding: .utf8)!
    #expect(some.contains("\"project_id\":\"waggle\""))
    let seen = String(data: try JSONEncoder().encode(CaseMarkAnswerSeenParams(caseId: "c")), encoding: .utf8)!
    #expect(seen.contains("\"case_id\":\"c\""))
}
