import ActivityKit
import WidgetKit
import SwiftUI

@main
struct TripWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TripAttributes.self) { context in
            HStack(spacing: 14) {
                Image(systemName: "car.fill").font(.title).foregroundStyle(.mint)
                VStack(alignment: .leading, spacing: 4) {
                    Text("FairFares").foregroundStyle(.mint).font(.caption.bold())
                    Text(context.isStale ? "Open FairFares for an update" : context.state.stage).font(.headline)
                    if !context.isStale, let minutes = context.state.etaMinutes {
                        Text("ETA · \(minutes) min").font(.headline).foregroundStyle(.mint)
                    } else if !context.isStale {
                        Text("Updated \(context.state.updated, style: .time)").font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer()
            }.padding().activityBackgroundTint(Color(red: 0.06, green: 0.14, blue: 0.11)).foregroundStyle(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Label("FairFares", systemImage: "car.fill").foregroundStyle(.mint) }
                DynamicIslandExpandedRegion(.trailing) {
                    if !context.isStale, let minutes = context.state.etaMinutes {
                        Text("ETA · \(minutes) min").font(.headline).foregroundStyle(.mint)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) { Text(context.isStale ? "Open FairFares for an update" : context.state.stage) }
            } compactLeading: {
                Image(systemName: "car.fill").foregroundStyle(.mint)
            } compactTrailing: {
                if !context.isStale, let minutes = context.state.etaMinutes {
                    Text("\(minutes)m").monospacedDigit().foregroundStyle(.mint)
                        .accessibilityLabel("Estimated arrival in \(minutes) minutes")
                } else {
                    Text(context.isStale ? "Open" : context.state.stage.contains("Arrived") ? "Here" : "Trip")
                }
            } minimal: {
                Image(systemName: context.isStale ? "clock" : "car.fill").foregroundStyle(.mint)
            }
        }
    }
}
