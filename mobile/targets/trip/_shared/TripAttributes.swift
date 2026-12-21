import ActivityKit
import Foundation

@available(iOS 16.2, *)
struct TripAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        let stage: String
        let updated: Date
        let etaMinutes: Int?
    }
    let trip: String
}

@available(iOSApplicationExtension, unavailable)
@objc(FairFaresTripBridge)
final class FairFaresTripBridge: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }

    @objc(readPushToken:callback:)
    func readPushToken(_ trip: String, callback: @escaping ([Any]) -> Void) {
        if #available(iOS 16.2, *),
           let token = Activity<TripAttributes>.activities.first(where: { $0.attributes.trip == trip })?.pushToken {
            #if DEBUG
            let environment = "sandbox"
            #else
            let environment = "production"
            #endif
            callback([token.map { String(format: "%02x", $0) }.joined(), environment])
        } else {
            callback(["", ""])
        }
    }

    @objc(sync:stage:eta:expires:)
    func sync(_ trip: String, stage: String, eta: NSNumber, expires: NSNumber) {
        if #available(iOS 16.2, *) {
            Task { @MainActor in
                for activity in Activity<TripAttributes>.activities where activity.attributes.trip != trip {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
                guard !trip.isEmpty, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
                let now = Date()
                let deadline = Date(timeIntervalSince1970: expires.doubleValue / 1000)
                let minutes = eta.intValue > 0 && deadline > now ? eta.intValue : nil
                let state = TripAttributes.ContentState(stage: stage, updated: now, etaMinutes: minutes)
                let content = ActivityContent(state: state, staleDate: minutes == nil ? now.addingTimeInterval(90) : deadline)
                if let current = Activity<TripAttributes>.activities.first(where: { $0.attributes.trip == trip }) {
                    await current.update(content)
                } else {
                    do {
                        _ = try Activity.request(attributes: TripAttributes(trip: trip), content: content, pushType: .token)
                    } catch {
                        NSLog("FairFares Live Activity unavailable: %@", error.localizedDescription)
                    }
                }
            }
        }
    }
}
