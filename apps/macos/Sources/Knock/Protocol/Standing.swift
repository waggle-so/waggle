import Foundation

// Does a decision still stand? (WAG-436) The daemon works this out in one place; the app only shows it.
// docs/protocol-mvp.md "Decisions that stand". Every field is optional on the wire, so an older daemon
// that sends none of this still decodes.

/// One decision in a chain: the case, the decision inside an ask with several, its question, its pick and when it
/// was decided. `title` is the question. The pick is the main text wherever a ref shows (WAG-436).
struct DecisionRef: Codable, Equatable, Sendable, Identifiable {
    let caseId: String
    /// The decision inside an ask with several decisions. `nil` for a one-decision ask and for a whole ask.
    let itemId: String?
    let title: String
    /// The pick as a short title. `nil` from an older daemon: the question stands in.
    let pick: String?
    let decidedAt: String
    var id: String { itemId.map { "\(caseId)#\($0)" } ?? caseId }

    init(caseId: String, itemId: String? = nil, title: String, pick: String? = nil, decidedAt: String) {
        self.caseId = caseId
        self.itemId = itemId
        self.title = title
        self.pick = pick
        self.decidedAt = decidedAt
    }

    private enum CodingKeys: String, CodingKey {
        case caseId = "case_id", itemId = "item_id", title, pick, decidedAt = "decided_at"
    }

    /// The main text: the pick, else the question.
    var mainText: String {
        let p = pick?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return p.isEmpty ? title : p
    }

    /// The question as the small line, only when it differs from the main text.
    var smallLine: String? {
        title == mainText || title.isEmpty ? nil : title
    }
}

enum StandingState: String, Codable, Equatable, Sendable {
    case stands
    case replaced
}

/// The state of one decision, as `case.get` sends it.
struct Standing: Codable, Equatable, Sendable {
    let state: StandingState
    /// The pick of this decision, and the human's own note on it ("You wrote"). Both `nil` from an older daemon.
    let pick: String?
    let note: String?
    /// When this decision was made.
    let decidedAt: String?
    /// Replaced only: the current decision at the end of the chain. `decidedAt` is when it replaced this one.
    let replacedBy: DecisionRef?
    /// The decision this one replaced (its direct earlier one), if any.
    let replaced: DecisionRef?
    /// The whole chain, oldest first, when it holds 2 or more decisions. The last one is the current one.
    let history: [DecisionRef]

    private enum CodingKeys: String, CodingKey {
        case state, pick, note, decidedAt = "decided_at", replacedBy = "replaced_by", replaced, history
    }

    init(state: StandingState, pick: String? = nil, note: String? = nil, decidedAt: String? = nil, replacedBy: DecisionRef? = nil, replaced: DecisionRef? = nil, history: [DecisionRef] = []) {
        self.state = state
        self.pick = pick
        self.note = note
        self.decidedAt = decidedAt
        self.replacedBy = replacedBy
        self.replaced = replaced
        self.history = history
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(StandingState.self, forKey: .state)
        pick = try c.decodeIfPresent(String.self, forKey: .pick)
        let n = try c.decodeIfPresent(String.self, forKey: .note)
        note = (n?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true) ? nil : n
        decidedAt = try c.decodeIfPresent(String.self, forKey: .decidedAt)
        replacedBy = try c.decodeIfPresent(DecisionRef.self, forKey: .replacedBy)
        replaced = try c.decodeIfPresent(DecisionRef.self, forKey: .replaced)
        history = try c.decodeIfPresent([DecisionRef].self, forKey: .history) ?? []
    }
}
