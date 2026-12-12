"""Race definitions: which Wikipedia page holds each seat's most recent election."""

STATES = {
 "AL":("Alabama","01"),"AK":("Alaska","02"),"AZ":("Arizona","04"),"AR":("Arkansas","05"),
 "CA":("California","06"),"CO":("Colorado","08"),"CT":("Connecticut","09"),"DE":("Delaware","10"),
 "FL":("Florida","12"),"GA":("Georgia","13"),"HI":("Hawaii","15"),"ID":("Idaho","16"),
 "IL":("Illinois","17"),"IN":("Indiana","18"),"IA":("Iowa","19"),"KS":("Kansas","20"),
 "KY":("Kentucky","21"),"LA":("Louisiana","22"),"ME":("Maine","23"),"MD":("Maryland","24"),
 "MA":("Massachusetts","25"),"MI":("Michigan","26"),"MN":("Minnesota","27"),"MS":("Mississippi","28"),
 "MO":("Missouri","29"),"MT":("Montana","30"),"NE":("Nebraska","31"),"NV":("Nevada","32"),
 "NH":("New Hampshire","33"),"NJ":("New Jersey","34"),"NM":("New Mexico","35"),"NY":("New York","36"),
 "NC":("North Carolina","37"),"ND":("North Dakota","38"),"OH":("Ohio","39"),"OK":("Oklahoma","40"),
 "OR":("Oregon","41"),"PA":("Pennsylvania","42"),"RI":("Rhode Island","44"),"SC":("South Carolina","45"),
 "SD":("South Dakota","46"),"TN":("Tennessee","47"),"TX":("Texas","48"),"UT":("Utah","49"),
 "VT":("Vermont","50"),"VA":("Virginia","51"),"WA":("Washington","53"),"WV":("West Virginia","54"),
 "WI":("Wisconsin","55"),"WY":("Wyoming","56"),
}

SEN_CLASS2_2026 = "AL AK AR CO DE GA ID IL IA KS KY LA ME MA MI MN MS MT NE NH NJ NM NC OK OR RI SC SD TN TX VA WV WY".split()
SEN_CLASS3_2026_SPECIAL = ["FL", "OH"]
SEN_CLASS3_2022 = "AL AK AZ AR CA CO CT GA HI ID IL IN IA KS KY LA MD MO NV NH NY NC ND OK OR PA SC SD UT VT WA WI".split()
SEN_CLASS1_2024 = "AZ CA CT DE FL HI IN ME MD MA MI MN MS MO MT NE NV NJ NM NY ND OH PA RI TN TX UT VT VA WA WV WI WY".split()

GOV_YEAR = {}
for s in "AL AK AZ AR CA CO CT FL GA HI ID IL IA KS ME MD MA MI MN NE NV NH NM NY OH OK OR PA RI SC SD TN TX VT WI WY".split():
    GOV_YEAR[s] = 2026
for s in ["NJ", "VA"]:
    GOV_YEAR[s] = 2025
for s in "DE IN MO MT NC ND UT WA WV".split():
    GOV_YEAR[s] = 2024
for s in ["KY", "LA", "MS"]:
    GOV_YEAR[s] = 2023


def senate_races():
    out = []
    for s in SEN_CLASS2_2026:
        out.append(dict(state=s, year=2026, cls=2, special=False,
                        page=f"2026 United States Senate election in {STATES[s][0]}"))
    for s in SEN_CLASS3_2026_SPECIAL:
        out.append(dict(state=s, year=2026, cls=3, special=True,
                        page=f"2026 United States Senate special election in {STATES[s][0]}"))
    for s in SEN_CLASS3_2022:
        out.append(dict(state=s, year=2022, cls=3, special=False,
                        page=f"2022 United States Senate election in {STATES[s][0]}"))
    for s in SEN_CLASS1_2024:
        out.append(dict(state=s, year=2024, cls=1, special=False,
                        page=f"2024 United States Senate election in {STATES[s][0]}"))
    return out


def governor_races():
    return [dict(state=s, year=y, page=f"{y} {STATES[s][0]} gubernatorial election")
            for s, y in sorted(GOV_YEAR.items())]
