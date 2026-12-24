"""FairFares system copy. Never translate a user's own words or place names."""
import re


TRIP_TE = {
    "Driver is on the way": "డ్రైవర్ మీ దగ్గరికి వస్తున్నారు",
    "Heading to pickup": "పికప్‌కి వెళ్తున్నారు",
    "Heading to destination": "గమ్యానికి వెళ్తున్నారు",
    "Arrived at pickup": "పికప్ దగ్గరికి వచ్చేశారు",
    "Arrived at destination": "గమ్యానికి చేరుకున్నారు",
    "Ride in progress": "రైడ్ నడుస్తోంది",
    "Your stop is next": "తర్వాతి స్టాప్ మీదే",
    "Trip ended": "రైడ్ ముగిసింది",
}


def trip_te(stage):
    match = re.fullmatch(r"(\d+) (pickup|stop)s? before you(?:rs)?", stage)
    if not match:
        return TRIP_TE.get(stage, "రైడ్ అప్‌డేట్" if stage else "")
    n, kind = match.groups()
    word = ("పికప్" if kind == "pickup" else "స్టాప్") + ("" if n == "1" else "‌లు")
    return f"మీ వంతుకు ముందు ఇంకా {n} {word}"


RIDES = {
    "ACCEPTED": "డ్రైవర్ మీ రైడ్‌కి ఓకే చెప్పారు",
    "DECLINED": "డ్రైవర్ మీ రిక్వెస్ట్‌ని తీసుకోలేకపోయారు",
    "EN_ROUTE": TRIP_TE["Driver is on the way"],
    "ARRIVED": "డ్రైవర్ పికప్ దగ్గరికి వచ్చేశారు",
    "IN_PROGRESS": "మీ రైడ్ మొదలైంది",
    "COMPLETED": "మీ రైడ్ పూర్తయింది",
    "CANCELLED": "రైడ్ క్యాన్సిల్ అయింది",
    "WITHDRAWN": "డ్రైవర్ రైడ్ లిస్టింగ్ తీసేశారు",
}

RENTALS = {
    "HOLD_PAYMENT_CONFIRMED": ("10% అడ్వాన్స్ అందింది", "బుకింగ్ ఖరారైంది. కారు తీసుకునేలోపు మిగతా మొత్తం చెల్లించండి."),
    "FULL_PAYMENT_CONFIRMED": ("కారు అద్దె పూర్తిగా చెల్లించారు", "డిపాజిట్ వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "EXTENSION_PAID": ("అదనపు సమయానికి పేమెంట్ అందింది", "కొత్త రిటర్న్ టైమ్ మీ బుకింగ్‌లో చూడండి."),
    "PAYMENT_FAILED": ("పేమెంట్ పూర్తి కాలేదు", "మళ్లీ ప్రయత్నించండి లేదా వేరే పేమెంట్ పద్ధతి ఎంచుకోండి."),
    "SECURITY_DEPOSIT_AUTHORIZED": ("డిపాజిట్ అమౌంట్ హోల్డ్‌లో ఉంది", "వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "SECURITY_DEPOSIT_RELEASED": ("డిపాజిట్‌పై హోల్డ్ తీసేశాం", "మీ బ్యాంకులో కనిపించడానికి కొంత టైమ్ పట్టొచ్చు."),
    "BOOKING_CREATED": ("కారు బుకింగ్ మొదలైంది", "బుకింగ్ ఖరారు చేయడానికి పేమెంట్ పూర్తి చేయండి."),
    "CANCELLED": ("కారు బుకింగ్ క్యాన్సిల్ అయింది", "వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "CANCELLATION_REQUESTED": ("క్యాన్సిల్ చేయమని మీరు పంపిన రిక్వెస్ట్ అందింది", "రివ్యూ పూర్తయ్యాక మీకు తెలియజేస్తాం."),
    "MODIFICATION_REQUESTED": ("బుకింగ్ మార్పుల కోసం మీ రిక్వెస్ట్ అందింది", "రివ్యూ పూర్తయ్యాక మీకు తెలియజేస్తాం."),
    "PICKUP_24H": ("రేపే మీ కారు పికప్", "పికప్ టైమ్, అడ్రస్ మీ బుకింగ్‌లో చూసుకోండి."),
    "PICKUP_2H": ("కారు పికప్‌కి ఇంకా రెండు గంటల్లోపే ఉంది", "పికప్ టైమ్, అడ్రస్ చూసుకోండి."),
    "RETURN_24H": ("రేపు కారు తిరిగి ఇవ్వాలి", "రిటర్న్ టైమ్, అడ్రస్ మీ బుకింగ్‌లో చూసుకోండి."),
    "RETURN_2H": ("కారు తిరిగి ఇవ్వడానికి రెండు గంటల్లోపే ఉంది", "రిటర్న్ టైమ్, అడ్రస్ చూసుకోండి."),
    "TRIP_COMPLETED": ("కారు రెంటల్ పూర్తయింది", "రసీదు, డాక్యుమెంట్లు మీ బుకింగ్‌లో ఉన్నాయి."),
    "PICKUP_ACCEPTANCE_REQUESTED": ("కారు కండిషన్ రిపోర్ట్ రెడీగా ఉంది", "కారు తీసుకునే ముందు రిపోర్ట్ చూసి సంతకం చేయండి."),
    "RETURN_REVIEW_STARTED": ("కారు రిటర్న్ రివ్యూ మొదలైంది", "ఫొటోలు, డిపాజిట్ వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "RETURN_COMPLETED": ("కారు తిరిగి ఇచ్చారు", "ఫొటోలు, డిపాజిట్ వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "RETURN_REVIEW_COMPLETED": ("కారు రిటర్న్ రివ్యూ పూర్తయింది", "డిపాజిట్ వివరాలు మీ బుకింగ్‌లో చూడండి."),
    "RETURN_REVIEW_HELD": ("కారు రిటర్న్ ఇంకా రివ్యూలో ఉంది", "డిపాజిట్ వివరాలు మీ బుకింగ్‌లో చూడండి."),
}
FESTIVALS = dict(zip(
    ("makar-sankranti","republic-day","holi","independence-day","raksha-bandhan","navratri","diwali","christmas"),
    ("సంక్రాంతి","గణతంత్ర దినోత్సవ","హోలీ","స్వాతంత్ర్య దినోత్సవ","రాఖీ పండుగ","దసరా నవరాత్రి","దీపావళి","క్రిస్మస్")))
CATEGORIES = {"carpool":"కార్‌పూల్", "housing":"ఇళ్లు, రూములు", "support":"సపోర్ట్",
              "chitthi":"చిట్టి", "marketing":"ఆఫర్లు", "rentals":"కారు రెంటల్"}


def localized_push(language, title, body, data):
    if language != "te":
        return title, body
    kind = data.get("type")
    status = data.get("status")
    if data.get("diagnosticId") or kind == "NOTIFICATION_TEST":
        category = CATEGORIES.get(data.get("testCategory"), "FairFares")
        return f"{category} నోటిఫికేషన్ టెస్ట్", "మీ ఫోన్‌కి నోటిఫికేషన్లు వస్తున్నాయి!"
    if data.get("repeatCount"):
        label = {"ACCEPTED":"రైడ్‌లు ఖరారయ్యాయి", "DECLINED":"డ్రైవర్ అభ్యర్థనను తిరస్కరించారు",
                 "CANCELLED":"రైడ్‌లు రద్దయ్యాయి"}.get(status, "రైడ్‌లు బుక్ అయ్యాయి" if kind == "CARPOOL_INSTANT_BOOKING" else "కొత్త రైడ్ అభ్యర్థన")
        return label, f"{data['repeatCount']} తేదీలు · వివరాల కోసం యాక్టివిటీ చూడండి."
    if kind == "CARPOOL_MATCH":
        route = body.removeprefix("A ride is available for ").removesuffix(". Open FairFares to view it.")
        return "మీ రూట్‌లో రైడ్ దొరికింది!", f"{route} వెళ్లాలనుకుంటున్నారా? రైడ్ వివరాలు చూడండి."
    if kind in ("CARPOOL_REQUEST", "CARPOOL_INSTANT_BOOKING"):
        if kind == "CARPOOL_INSTANT_BOOKING":
            return "మీ రైడ్‌లో సీటు బుక్ అయింది", body.replace(" booked your ride: ", " మీ రైడ్ బుక్ చేశారు · ", 1)
        text = re.sub(r"\. Total detour: (\d+) min · (.+) added\.$", r". అదనంగా \1 నిమిషాలు · \2", body)
        return "మీ రూట్‌లో రైడ్ రిక్వెస్ట్ వచ్చింది", text if text != "A rider needs a compatible carpool route." else "రిక్వెస్ట్ వివరాలు చూడండి."
    if kind == "CARPOOL_DRIVER_ARRIVAL_CHECK":
        if "destination" in title:
            return "డ్రాప్ దగ్గరికి వచ్చారా?", "చేరుకున్నాక యాప్‌లో డ్రాప్ కన్ఫర్మ్ చేయండి."
        return "పికప్ దగ్గరికి వచ్చారా?", "చేరుకున్నాక యాప్‌లో వచ్చేశానని కన్ఫర్మ్ చేయండి."
    if kind == "CARPOOL_ETA":
        return f"డ్రైవర్ ఇంకా సుమారు {data.get('etaMinutes')} నిమిషాల్లో వస్తారు", "డ్రైవర్ ఎక్కడున్నారో మ్యాప్‌లో చూడండి."
    if kind == "CARPOOL_STATUS":
        if status == "WITHDRAWN":
            return RIDES[status], "మీ రూట్‌లో మరో రైడ్ దొరికితే చెబుతాం."
        if status == "NO_SHOW":
            return ("డ్రైవర్ రాలేదని రిపోర్ట్ చేశారు" if title.startswith("Driver") else "రైడర్ రాలేదని రిపోర్ట్ చేశారు"), body
        if status == "EN_ROUTE" and data.get("phase"):
            place = body.removeprefix("Your driver is heading to ").removesuffix(".")
            return (TRIP_TE["Your stop is next"] if data["phase"] == "DROPOFF" else RIDES[status]), f"డ్రైవర్ {place} వైపు వెళ్తున్నారు." if data["phase"] == "DROPOFF" else f"డ్రైవర్ {place} వైపు వస్తున్నారు."
        label = "మీరు గమ్యానికి చేరుకున్నారు" if title == "You have reached your destination" else RIDES.get(status, "మీ రైడ్ అప్‌డేట్")
        text = re.sub(r"^Driver is (.+?) from pickup\.", r"డ్రైవర్ పికప్‌కి \1 దూరంలో ఉన్నారు.", body).replace("Vehicle: ", "వాహనం: ", 1)
        return label, text if not text.startswith("Open FairFares") else "రైడ్ వివరాలు యాప్‌లో చూడండి."
    if kind in ("CARPOOL_RATING", "USER_RATING"):
        stars = re.search(r"(\d+)-star", body)
        return "మీకు కొత్త రేటింగ్ వచ్చింది", f"మీకు {stars[1]} స్టార్లు ఇచ్చారు." if stars else "వివరాలు యాప్‌లో చూడండి."
    if kind == "CARPOOL_VERIFICATION":
        return ("డ్రైవర్ వెరిఫికేషన్ పూర్తయింది", "ఇకపై రైడర్లకు మీ వెరిఫైడ్ బ్యాడ్జ్ కనిపిస్తుంది.") if status == "VERIFIED" else ("వెరిఫికేషన్‌కి మళ్లీ ఫొటోలు కావాలి", "యాప్‌లో సూచనలు చూసి స్పష్టమైన ఫొటోలు మళ్లీ పంపండి.")
    if kind == "HOUSING_MATCH":
        count = data.get("matchCount", 1)
        place = body.rpartition(" is available near ")[0]
        return ("మీకు సరిపోయే లిస్టింగ్ దొరికింది!" if count == 1 else f"మీకు సరిపోయే {count} లిస్టింగ్‌లు దొరికాయి!"), f"{data.get('matchScope') or 'మీ ఏరియా'} దగ్గర {place or 'కొత్త లిస్టింగ్'} చూడండి."
    if kind == "RENTAL_BOOKING":
        if str(data.get("event", "")).startswith("STATUS_"):
            label = {"CONFIRMED": "మీ కారు బుకింగ్ ఖరారైంది", "MODIFIED": "మీ బుకింగ్‌లో మార్పులు చేశాం",
                     "CANCELLATION_REQUESTED": "క్యాన్సిలేషన్ రిక్వెస్ట్ రివ్యూలో ఉంది", "CANCELLED": "మీ బుకింగ్ క్యాన్సిల్ అయింది",
                     "PICKED_UP": "కారు పికప్ పూర్తయింది", "RETURNED": "కారు తిరిగి ఇచ్చారు",
                     "EXPIRED_HOLD": "పేమెంట్ గడువు ముగిసింది"}.get(status, "మీ బుకింగ్ అప్‌డేట్")
            return label, f"బుకింగ్ {data.get('bookingId', '')} వివరాలు యాప్‌లో చూడండి."
        label, text = RENTALS.get(data.get("event"), ("మీ కారు బుకింగ్ అప్‌డేట్", "తాజా వివరాలు మీ బుకింగ్‌లో చూడండి."))
        amount = re.search(r"[$₹][\d,.]+", body)
        return label, (amount[0] + " · " if amount else "") + text
    if kind == "SUPPORT_REPLY":
        return "సపోర్ట్ టీమ్ నుంచి రిప్లై వచ్చింది", body
    if kind == "COMMUNITY_ACCEPTED":
        return "మీ సమాధానాన్ని ఎంచుకున్నారు!", "మీ సమాధానం ఉపయోగపడిందని ప్రశ్న అడిగిన వాళ్లు చెప్పారు."
    if kind == "COMMUNITY_ANSWER":
        reply = data.get("guestReply") or "reply" in title.lower()
        return ("మీ కామెంట్‌కి రిప్లై వచ్చింది" if reply else "మీ ప్రశ్నకి సమాధానం వచ్చింది"), body.replace(" answered: ", " స్పందించారు · ", 1).replace(" replied in Ask Community: ", " రిప్లై ఇచ్చారు · ", 1)
    if kind == "CHITTHI_REACTION":
        return title, re.sub(r"^[Rr]eacted (.+) to your message$", r"మీ మెసేజ్‌కి \1 అని రియాక్ట్ అయ్యారు", body)
    if kind in ("CHITTHI_MESSAGE", "FCHAT_MESSAGE", "COMMUNITY_GUEST_MESSAGE"):
        guest = kind == "COMMUNITY_GUEST_MESSAGE"
        prefix = f"{data.get('senderName')}: " if guest else ""
        preview = body.removeprefix(prefix)
        if data.get("isMention") and not guest:
            return title, "గ్రూప్‌లో మిమ్మల్ని మెన్షన్ చేశారు"
        if data.get("systemPreview"):
            preview = {"New Chitthi letter":"చిట్టిలో కొత్త మెసేజ్ వచ్చింది", "Sent you a message":"మీకు మెసేజ్ పంపారు",
                       "Sent you a secure attachment":"మీకు ఫైల్ పంపారు"}.get(preview, preview)
        return ("చిట్టిలో కొత్త రిప్లై వచ్చింది" if guest else title), prefix + preview
    if kind == "FAIRFARES_PROMO":
        campaign = data.get("campaign")
        if campaign in ("carpool-driver", "carpool-rider", "carpool-return"):
            return carpool_promo_copy(data, language)
        if campaign == "housing-discovery":
            return f"{data.get('city')} దగ్గర {data.get('placeCount')} లిస్టింగ్‌లు", "మీ ఏరియాలో అందుబాటులో ఉన్న ఇళ్లు, రూములు చూడండి."
        if campaign == "denver-rentals":
            return "రోజుకి $25 నుంచి కారు అద్దెకు", "మీ తేదీలకు ఏ కార్లు ఉన్నాయో చూడండి. పన్నులు, ఇతర ఛార్జీలు ఉండొచ్చు."
        if campaign in FESTIVALS:
            return f"🎉 FairFares నుంచి {FESTIVALS[campaign]} శుభాకాంక్షలు!", "మీ దగ్గర్లో ఇళ్లు, షేర్ రైడ్లు, రెంటల్ ఆఫర్లు చూడండి."
    return "FairFares అప్‌డేట్", "తాజా వివరాలు యాప్‌లో చూడండి."


def carpool_promo_copy(data, language):
    campaign = data["campaign"]
    city = data.get("destination", "")
    if language == "te":
        city = {"Hyderabad":"హైదరాబాద్", "Warangal":"వరంగల్", "Vijayawada":"విజయవాడ",
                "Visakhapatnam":"విశాఖపట్నం", "Bengaluru":"బెంగళూరు", "Mumbai":"ముంబై",
                "Delhi":"ఢిల్లీ", "Pune":"పుణె", "Chennai":"చెన్నై", "Kamareddy":"కామారెడ్డి",
                "Nizamabad":"నిజామాబాద్"}.get(city, city)
        if campaign == "carpool-driver":
            return "ఈ వీకెండ్ కారులో వెళ్తున్నారా?", "సీట్లు ఖాళీగా ఉంటే రైడ్ షేర్ చేయండి. పెట్రోల్ ఖర్చు పంచుకోండి!"
        if campaign == "carpool-return":
            return f"{city}కి తిరిగి వెళ్తున్నారా?", "కార్‌పూల్‌లో సీటు చూసుకోండి. ఖర్చు పంచుకుని హాయిగా వెళ్లండి."
        return f"👑 {city} వెళ్తున్నారా?", "రాజులా ప్రయాణించండి! రైడ్ షేర్ చేసి ఖర్చు తగ్గించుకోండి."
    if campaign == "carpool-driver":
        return "Driving this weekend?", "Have an empty seat? Offer a ride and split the fuel cost."
    if campaign == "carpool-return":
        return f"Heading back to {city}?", "Find a seat in a carpool and share the cost of the trip home."
    return f"👑 Going to {city}?", "Travel like royalty. Share a ride and split the fare."
