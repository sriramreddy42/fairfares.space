import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct TripAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let stage: String
        let updated: Date
    }
    let trip: String
}

@available(iOSApplicationExtension, unavailable)
@objc(FairFaresTripBridge)
final class FairFaresTripBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }

    @objc(sync:stage:)
    func sync(_ trip: String, stage: String) {
        if #available(iOS 16.2, *) {
            Task { @MainActor in
                for activity in Activity<TripAttributes>.activities where activity.attributes.trip != trip {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
                guard !trip.isEmpty, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
                let state = TripAttributes.ContentState(stage: stage, updated: Date())
                let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(90))
                if let current = Activity<TripAttributes>.activities.first(where: { $0.attributes.trip == trip }) {
                    await current.update(content)
                } else {
                    do {
                        _ = try Activity.request(attributes: TripAttributes(trip: trip), content: content, pushType: nil)
                    } catch {
                        NSLog("FairFares Live Activity unavailable: %@", error.localizedDescription)
                    }
                }
            }
        }
    }
}
