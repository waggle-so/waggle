import Foundation

// Does a decision still stand? (WAG-436) The daemon works this out in one place; the app only shows it.
// docs/protocol-mvp.md "Decisions that stand". Every field is optional on the wire, so an older daemon
// that sends none of this still decodes.

/// One decision in a chain: the case, its title and when it was decided.
struct DecisionRef: Codable, Equatable, Sendable, Identifiable {
    let caseId: String
    let title: String
    let decidedAt: String
    var id: String { caseId }

    private enum CodingKeys: String, CodingKey {
        case caseId = "case_id", title, decidedAt = "decided_at"
    }
}

enum StandingState: String, Codable, Equatable, Sendable {
    case stands
    case replaced
}

/// The state of one decision, as `case.get` sends it.
struct Standing: Codable, Equatable, Sendable {
    let state: StandingState
    /// When this decision was made.
    let decidedAt: String?
    /// Replaced only: the current decision at the end of the chain. `decidedAt` is when it replaced this one.
    let replacedBy: DecisionRef?
    /// The decision this one replaced (its direct earlier one), if any.
    let replaced: DecisionRef?
    /// The whole chain, oldest first, when it holds 2 or more decisions. The last one is the current one.
    let history: [DecisionRef]

    private enum CodingKeys: String, CodingKey {
        case state, decidedAt = "decided_at", replacedBy = "replaced_by", replaced, history
    }

    init(state: StandingState, decidedAt: String? = nil, replacedBy: DecisionRef? = nil, replaced: DecisionRef? = nil, history: [DecisionRef] = []) {
        self.state = state
        self.decidedAt = decidedAt
        self.replacedBy = replacedBy
        self.replaced = replaced
        self.history = history
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(StandingState.self, forKey: .state)
        decidedAt = try c.decodeIfPresent(String.self, forKey: .decidedAt)
        replacedBy = try c.decodeIfPresent(DecisionRef.self, forKey: .replacedBy)
        replaced = try c.decodeIfPresent(DecisionRef.self, forKey: .replaced)
        history = try c.decodeIfPresent([DecisionRef].self, forKey: .history) ?? []
    }
}
