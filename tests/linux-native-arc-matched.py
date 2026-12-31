import json,sys
old,new=(json.load(open(p)) for p in sys.argv[1:3])
for fixture in ("arc","arc-flags"):
    before,after=old[fixture],new[fixture]
    summary={}
    for pair in ("nativeVsAuroraWeb","auroraWebVsChromiumSvg","nativeVsChromiumSvg"):
        b,a=before[pair],after[pair]
        summary[pair]={"beforeGt64":b["gt64"],"afterGt64":a["gt64"],"beforeInteriorGt16":b["interiorGt16"],"afterInteriorGt16":a["interiorGt16"],"beforeMean":b["meanMaxDelta"],"afterMean":a["meanMaxDelta"]}
    print("AURORA_SIGNED_ARC_MATCHED",fixture,json.dumps(summary))
    # Require a substantial geometry-error reduction against independent SVG
    # on both Aurora hosts. Native-vs-Aurora retains actual same-source parity.
    for pair in ("auroraWebVsChromiumSvg","nativeVsChromiumSvg"):
        assert before[pair]["gt64"]>after[pair]["gt64"],(fixture,pair,summary)
    assert after["nativeVsAuroraWeb"]["interiorGt16"]<=before["nativeVsAuroraWeb"]["interiorGt16"]+2,(fixture,summary)
