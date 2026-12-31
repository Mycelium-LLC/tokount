import Foundation

struct Period: Codable { let from, to: String; let tokens: Int; let cost: Double?; let unpricedTokens: Int }
struct Agent: Codable {
    let agent, state, schema: String
    let files, accepted, unreadable, invalidLines: Int
    let lastUsage: String?
    let periods: [String: Period]
}
struct Report: Codable { let version: Int; let observedAt, timezone: String; let agents: [Agent] }

let staleAfter: TimeInterval = 15 * 60

func parseDate(_ text: String) -> Date? {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.date(from: text)
}

func decode(_ data: Data) -> Report? {
    guard let report = try? JSONDecoder().decode(Report.self, from: data), report.version == 1 else { return nil }
    return report
}

func compact(_ value: Int) -> String {
    for (size, unit) in [(1e9, "B"), (1e6, "M"), (1e3, "K")] where Double(value) >= size {
        return String(format: "%.1f%@", Double(value) / size, unit)
    }
    return String(value)
}

func money(_ period: Period) -> String {
    guard let cost = period.cost else { return period.tokens == 0 ? "no usage" : "not priced" }
    return String(format: "about $%.2f at list prices", cost)
}

/// Last 7 days against the 7 before. No baseline is said, never shown as 0%.
func change(_ last: Int, _ previous: Int) -> String {
    if previous == 0 { return last == 0 ? "no usage in 14 days" : "no earlier usage to compare" }
    return String(format: "%+.0f%% vs previous 7 days", (Double(last) / Double(previous) - 1) * 100)
}

func isStale(_ report: Report, failed: Bool, now: Date) -> Bool {
    guard let observed = parseDate(report.observedAt) else { return true }
    return failed || now.timeIntervalSince(observed) > staleAfter
}

struct Line { let text: String; var detail: [String] = [] }
struct View { let title: String; let spoken: String; let lines: [Line] }

func present(_ report: Report?, failure: String?, now: Date) -> View {
    guard let report else {
        let why = failure ?? "Reading local history…"
        return View(title: failure == nil ? "Tokount …" : "Tokount: no data", spoken: "Tokount, no data. \(why)", lines: [Line(text: why)])
    }
    let stale = isStale(report, failed: failure != nil, now: now)
    let readable = report.agents.filter { $0.state == "available" || $0.state == "partial" }
    let gaps = report.agents.contains { $0.state != "available" }
    let week = readable.reduce(0) { $0 + ($1.periods["last7"]?.tokens ?? 0) }
    let before = readable.reduce(0) { $0 + ($1.periods["previous7"]?.tokens ?? 0) }
    let number = readable.isEmpty ? "no data" : "\(compact(week)) 7d"
    let title = "Tokount \(number)\(gaps && !readable.isEmpty ? " (gaps)" : "")\(stale ? " (stale)" : "")"
    let spoken = "Tokount, \(readable.isEmpty ? "no data" : "\(compact(week)) tokens in the last 7 days, \(change(week, before))")\(gaps ? ", some readers have gaps" : "")\(stale ? ", stale" : "")"

    var lines = [Line(text: "\(stale ? "Stale" : "Fresh") · read \(local(report.observedAt, report.timezone))")]
    if let failure { lines.append(Line(text: "Last refresh failed: \(failure)")) }
    if let span = readable.first?.periods["last7"], let earlier = readable.first?.periods["previous7"] {
        lines.append(Line(text: "All readable: \(compact(week)) tokens · \(change(week, before))", detail: [
            "Last 7 days (\(span.from) to \(span.to)): \(week) tokens",
            "Previous 7 days (\(earlier.from) to \(earlier.to)): \(before) tokens",
            "Timezone: \(report.timezone)",
            "Source: \(readable.map { $0.agent.capitalized }.joined(separator: ", ")) history on this Mac",
            "Observed: \(local(report.observedAt, report.timezone))",
            "Gaps: \(gaps ? report.agents.filter { $0.state != "available" }.map { "\($0.agent.capitalized) \($0.state)" }.joined(separator: ", ") : "none found by the readers")"
        ]))
    }
    for agent in report.agents {
        let name = agent.agent.capitalized
        let last = agent.periods["last7"]?.tokens ?? 0
        let summary: String
        switch agent.state {
        case "missing": summary = "missing: no history folder found"
        case "empty": summary = "empty: folder found, no usage records"
        default: summary = "\(compact(last)) 7d · \(change(last, agent.periods["previous7"]?.tokens ?? 0))\(agent.state == "partial" ? " · partial" : "")"
        }
        var detail: [String] = []
        for (key, label) in [("today", "Today"), ("last7", "Last 7 days"), ("previous7", "Previous 7 days")] {
            guard let period = agent.periods[key] else { continue }
            let span = period.from == period.to ? period.from : "\(period.from) to \(period.to)"
            if agent.state == "missing" || agent.state == "empty" { detail.append("\(label) (\(span)): no data"); continue }
            detail.append("\(label) (\(span)): \(period.tokens) tokens, \(money(period))")
            if period.unpricedTokens > 0 { detail.append("    Estimate leaves out \(period.unpricedTokens) unpriced tokens") }
        }
        detail += [
            "Timezone: \(report.timezone)",
            "Source: \(name) history on this Mac (\(agent.schema), \(agent.files) files)",
            "Observed: \(local(report.observedAt, report.timezone))",
            "Last usage: \(agent.lastUsage.map { local($0, report.timezone) } ?? "none")",
            agent.unreadable + agent.invalidLines > 0 ? "Gaps: \(agent.unreadable) unreadable files or folders, \(agent.invalidLines) invalid lines"
                : agent.state == "available" ? "Gaps: none found by the reader" : "Gaps: \(summary)"
        ]
        lines.append(Line(text: "\(name): \(summary)", detail: detail))
    }
    return View(title: title, spoken: spoken, lines: lines)
}

func local(_ iso: String, _ zone: String) -> String {
    guard let date = parseDate(iso) else { return iso }
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = TimeZone(identifier: zone) ?? .current
    format.dateFormat = "yyyy-MM-dd HH:mm"
    return format.string(from: date)
}
