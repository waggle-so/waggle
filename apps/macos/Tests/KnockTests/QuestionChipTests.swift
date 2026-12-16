import Testing
import Foundation
@testable import Knock

@Test func chipFollowsQuestionMarkUntilClicked() {
  var s = QuestionChipState()
  #expect(s.isOn(text: "Go with A") == false)
  #expect(s.isOn(text: "Why?") == true)
  #expect(s.isOn(text: "なぜ？") == true)
  s.toggle(text: "Why?")
  #expect(s.isOn(text: "Why?") == false)
  #expect(s.isOn(text: "Why? And how?") == false)
  s.reset()
  #expect(s.isOn(text: "Why?") == true)
}

@Test func manualOnWithoutQuestionMark() {
  var s = QuestionChipState()
  s.toggle(text: "Tell me about the Word file")
  #expect(s.isOn(text: "Tell me about the Word file") == true)
}

@Test func pendingReplyKeepsAsksQuestionAndOldFilesReadFalse() throws {
  let r = PendingReply(caseId: "c", idempotencyKey: "k", choice: nil, message: "Why?", comments: [], captures: [], asksQuestion: true)
  let back = try JSONDecoder().decode(PendingReply.self, from: JSONEncoder().encode(r))
  #expect(back.asksQuestion == true)
  let s = String(data: try JSONEncoder().encode(ReplySubmitParams(caseId: "c", idempotencyKey: "k", choice: nil, message: nil, comments: [], captures: [], intent: .decision, asksQuestion: false)), encoding: .utf8)!
  #expect(s.contains("\"asks_question\":false"))
  let old = #"{"case_id":"c","idempotency_key":"k","comments":[],"captures":[]}"#
  #expect(try JSONDecoder().decode(PendingReply.self, from: Data(old.utf8)).asksQuestion == false)
}
