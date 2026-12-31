import Foundation

struct Period: Codable { let startDate, endDateExclusive: String }
struct Total: Codable { let tokens: Int; let cost: Double?; let unpricedTokens: Int }
struct Measurement: Codable { let known: Bool; let value: Total?; let observed: Total }
struct Recovered: Codable { let current, previous: Total }
struct Agent: Codable {
    let agent, state, coverage, schema: String
    let files, accepted, unreadable, invalidLines: Int
    let lastUsage: String?
    let current, previous: Measurement
    let recovered: Recovered
}
struct Device: Codable { let id, coverage: String }
struct Incremental: Codable {
    let cacheSchema: String
    let cacheVersion, reusedFiles, readFiles: Int
    let pricesGenerated: String
    let recoveredPreviousGeneration: Bool
    let cacheWrite: String
}
struct Report: Codable {
    let schema: String
    let schemaVersion: Int
    let observedAt, timezone, coverage: String
    let device: Device
    let period, previousPeriod: Period
    let current, previous: Measurement
    let recovered: Recovered
    let agents: [Agent]
    let incremental: Incremental
}

let staleAfter: TimeInterval = 15 * 60

func parseDate(_ text: String) -> Date? {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.date(from: text)
}

func decode(_ data: Data) -> Report? {
    guard let report = try? JSONDecoder().decode(Report.self, from: data),
          report.schema == "tokount.local-report", report.schemaVersion == 1,
          valid(report) else { return nil }
    return report
}

func valid(_ total: Total) -> Bool { total.tokens >= 0 && total.unpricedTokens >= 0 && (total.cost == nil || total.cost! >= 0) }
func valid(_ measurement: Measurement) -> Bool {
    valid(measurement.observed) && (measurement.known ? measurement.value.map(valid) == true : measurement.value == nil)
}
func valid(_ period: Period) -> Bool {
    period.startDate.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        && period.endDateExclusive.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        && period.startDate < period.endDateExclusive
}
func valid(_ report: Report) -> Bool {
    let states = Set(["missing", "empty", "partial", "available"])
    let coverage = Set(["complete", "incomplete", "unknown"])
    guard TimeZone(identifier: report.timezone) != nil, valid(report.period), valid(report.previousPeriod),
          report.previousPeriod.endDateExclusive == report.period.startDate,
          coverage.contains(report.coverage), valid(report.current), valid(report.previous),
          valid(report.recovered.current), valid(report.recovered.previous),
          report.incremental.cacheSchema == "tokount.history-cache", report.incremental.cacheVersion == 2,
          report.incremental.reusedFiles >= 0, report.incremental.readFiles >= 0 else { return false }
    return report.agents.allSatisfy { source in
        states.contains(source.state) && coverage.contains(source.coverage) && source.files >= 0 && source.accepted >= 0
            && source.unreadable >= 0 && source.invalidLines >= 0 && valid(source.current) && valid(source.previous)
            && valid(source.recovered.current) && valid(source.recovered.previous)
    }
}

func compact(_ value: Int) -> String {
    for (size, unit) in [(1e9, "B"), (1e6, "M"), (1e3, "K")] where Double(value) >= size {
        return String(format: "%.1f%@", Double(value) / size, unit)
    }
    return String(value)
}

func money(_ total: Total) -> String {
    guard let cost = total.cost else { return total.tokens == 0 ? "no usage" : "not priced" }
    return String(format: "about $%.2f at list prices", cost)
}

func change(_ current: Measurement, _ previous: Measurement) -> String {
    guard current.known, previous.known, let now = current.value?.tokens, let before = previous.value?.tokens else { return "change unknown because coverage has gaps" }
    if before == 0 { return now == 0 ? "no usage in either week" : "no earlier usage to compare" }
    return String(format: "%+.0f%% vs previous week", (Double(now) / Double(before) - 1) * 100)
}

func isStale(_ report: Report, failed: Bool, now: Date) -> Bool {
    guard let observed = parseDate(report.observedAt) else { return true }
    return failed || now.timeIntervalSince(observed) > staleAfter
}

func span(_ period: Period) -> String { "\(period.startDate) to \(period.endDateExclusive) (end excluded)" }
func shown(_ measurement: Measurement) -> Int { measurement.known ? measurement.value?.tokens ?? 0 : measurement.observed.tokens }

struct Line { let text: String; var detail: [String] = [] }
struct View { let title: String; let spoken: String; let lines: [Line] }

func present(_ report: Report?, failure: String?, warning: String? = nil, now: Date) -> View {
    guard let report else {
        let why = failure ?? "Reading local history…"
        return View(title: failure == nil ? "Tokount …" : "Tokount: no data", spoken: "Tokount, no data. \(why)", lines: [Line(text: why)])
    }
    let stale = isStale(report, failed: failure != nil, now: now)
    let gaps = report.coverage != "complete"
    let week = shown(report.current)
    let number = report.current.known ? "\(compact(week)) week" : week > 0 ? "≥\(compact(week)) week" : "week unknown"
    let title = "Tokount \(number)\(gaps ? " (gaps)" : "")\(stale ? " (stale)" : "")"
    let spoken = "Tokount, \(report.current.known ? "\(compact(week)) tokens this week" : "at least \(compact(week)) observed tokens this week, total unknown")\(gaps ? ", some readers have gaps" : "")\(stale ? ", stale" : "")"
    var lines = [Line(text: "\(stale ? "Stale" : "Fresh") · read \(local(report.observedAt, report.timezone))")]
    if let failure { lines.append(Line(text: "Last refresh failed: \(failure)")) }
    if let warning { lines.append(Line(text: warning)) }
    lines.append(Line(text: "This device: \(report.current.known ? compact(week) : "at least \(compact(week))") tokens · \(change(report.current, report.previous))", detail: [
        "Current week (\(span(report.period))): \(report.current.known ? "\(report.current.value?.tokens ?? 0) tokens" : "total unknown; \(report.current.observed.tokens) observed")",
        "Previous week (\(span(report.previousPeriod))): \(report.previous.known ? "\(report.previous.value?.tokens ?? 0) tokens" : "total unknown; \(report.previous.observed.tokens) observed")",
        "Timezone: \(report.timezone)",
        "Coverage: this device · \(report.coverage)",
        "Observed: \(local(report.observedAt, report.timezone))",
        "Gaps: \(gaps ? report.agents.filter { $0.coverage != "complete" }.map { "\($0.agent.capitalized) \($0.state)" }.joined(separator: ", ") : "none found by the readers")"
    ]))
    for source in report.agents {
        let name = source.agent.capitalized
        let amount = shown(source.current)
        let summary: String
        switch source.state {
        case "missing": summary = "missing: source not observable"
        case "empty": summary = "empty: source observed, no supported usage"
        case "partial": summary = "at least \(compact(amount)) this week · partial"
        default: summary = "\(compact(amount)) this week · \(change(source.current, source.previous))"
        }
        let currentText = source.current.known ? "\(source.current.value?.tokens ?? 0) tokens, \(money(source.current.value!))" : "total unknown; \(source.current.observed.tokens) observed"
        let previousText = source.previous.known ? "\(source.previous.value?.tokens ?? 0) tokens, \(money(source.previous.value!))" : "total unknown; \(source.previous.observed.tokens) observed"
        let detail = [
            "Current week (\(span(report.period))): \(currentText)",
            "Previous week (\(span(report.previousPeriod))): \(previousText)",
            "Timezone: \(report.timezone)",
            "Source: \(name) history on this device (\(source.schema), \(source.files) files)",
            "Coverage: \(source.coverage)",
            "Observed: \(local(report.observedAt, report.timezone))",
            "Last supported usage: \(source.lastUsage.map { local($0, report.timezone) } ?? "none")",
            source.unreadable + source.invalidLines > 0 ? "Gaps: \(source.unreadable) unreadable files or folders, \(source.invalidLines) invalid records"
                : source.coverage == "complete" ? "Gaps: none found by the reader" : "Gaps: \(summary)"
        ] + (source.recovered.current.tokens + source.recovered.previous.tokens > 0 ? ["Recovered local evidence: \(source.recovered.current.tokens) current-week and \(source.recovered.previous.tokens) previous-week tokens; not included in current totals"] : [])
        lines.append(Line(text: "\(name): \(summary)", detail: detail))
    }
    if report.incremental.cacheWrite == "failed" { lines.append(Line(text: "Local incremental state could not be saved; this report is fresh")) }
    if report.incremental.recoveredPreviousGeneration { lines.append(Line(text: "Recovered the previous valid incremental state")) }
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