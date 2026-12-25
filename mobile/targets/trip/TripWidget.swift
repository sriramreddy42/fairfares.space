import ActivityKit
import WidgetKit
import SwiftUI

@main
struct TripWidget: Widget {
    private func telugu(_ stage: String) -> Bool {
        stage.unicodeScalars.contains { (0x0C00...0x0C7F).contains($0.value) }
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TripAttributes.self) { context in
            HStack(spacing: 14) {
                Image(systemName: "car.fill").font(.title).foregroundStyle(.mint)
                VStack(alignment: .leading, spacing: 4) {
                    Text("FairFares").foregroundStyle(.mint).font(.caption.bold())
                    Text(context.isStale ? (telugu(context.state.stage) ? "తాజా వివరాలకు FairFares తెరవండి" : "Open FairFares for an update") : context.state.stage).font(.headline)
                    if !context.isStale, let minutes = context.state.etaMinutes {
                        Text(telugu(context.state.stage) ? "ఇంకా సుమారు \(minutes) నిమిషాలు" : "ETA · \(minutes) min").font(.headline).foregroundStyle(.mint)
                    } else if !context.isStale {
                        Text(telugu(context.state.stage) ? "అప్‌డేట్ · \(context.state.updated, style: .time)" : "Updated \(context.state.updated, style: .time)").font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer()
            }.padding().activityBackgroundTint(Color(red: 0.06, green: 0.14, blue: 0.11)).foregroundStyle(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Label("FairFares", systemImage: "car.fill").foregroundStyle(.mint) }
                DynamicIslandExpandedRegion(.trailing) {
                    if !context.isStale, let minutes = context.state.etaMinutes {
                        Text(telugu(context.state.stage) ? "ఇంకా సుమారు \(minutes) నిమిషాలు" : "ETA · \(minutes) min").font(.headline).foregroundStyle(.mint)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) { Text(context.isStale ? (telugu(context.state.stage) ? "తాజా వివరాలకు FairFares తెరవండి" : "Open FairFares for an update") : context.state.stage) }
            } compactLeading: {
                Image(systemName: "car.fill").foregroundStyle(.mint)
            } compactTrailing: {
                if !context.isStale, let minutes = context.state.etaMinutes {
                    Text(telugu(context.state.stage) ? "\(minutes) ని." : "\(minutes)m").monospacedDigit().foregroundStyle(.mint)
                        .accessibilityLabel(telugu(context.state.stage) ? "ఇంకా సుమారు \(minutes) నిమిషాలు" : "Estimated arrival in \(minutes) minutes")
                } else {
                    Text(telugu(context.state.stage) ? (context.isStale ? "తెరవండి" : "రైడ్") : (context.isStale ? "Open" : context.state.stage.contains("Arrived") ? "Here" : "Trip"))
                }
            } minimal: {
                Image(systemName: context.isStale ? "clock" : "car.fill").foregroundStyle(.mint)
            }
        }
    }
}
