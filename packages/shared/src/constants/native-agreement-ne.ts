/**
 * The Native Branding agreement's Nepali, to read beside the English one that is signed
 * (Go: `hostels/native_agreement.go`, kept word for word in `native-agreement.en.json`).
 * Matched line by line, because a client's package decides which lines it has. A section with
 * a line that is not here is shown in English, never with an old meaning.
 */
type Section = { heading: string; points: string[] };

const AMOUNT = /Rs [\d,]+/g;

/** The line's Nepali, with this client's own amounts put back in. */
function inNepali(line: string) {
  const amounts = (line.match(AMOUNT) ?? []).map((amount) => amount.replace(/,$/, ""));

  return NATIVE_AGREEMENT_NE[line.replace(AMOUNT, "Rs #")]?.replace(/\{(\d)\}/g, (_, which: string) => amounts[Number(which)] ?? "");
}

export function nativeAgreementInNepali<T extends Section>(terms: T[]): Section[] {
  return terms.map((section) => {
    const heading = inNepali(section.heading);
    const points = section.points.map(inNepali);

    return heading && points.every((point) => point !== undefined) ? { heading, points: points as string[] } : section;
  });
}

export const NATIVE_AGREEMENT_INTRO_NE =
  "यो एग्रिमेन्ट HostelPalika चलाउने कम्पनी Softmato Technology Private Limited (हामी) र होस्टलको मालिक (तपाईं) बीचको हो। यो Native Branding को बारेमा हो: तपाईंको होस्टलको आफ्नै नाममा HostelPalika। पढ्न सजिलो होस् भनेर सरल भाषामा लेखेका छौं।";

const NATIVE_AGREEMENT_NE: Record<string, string> = {
  "1. What you rent":
    "१. तपाईंले के भाडामा लिनुहुन्छ",
  "Native Branding is HostelPalika's hostel portal under your own name, logo and colour, at your own web address.":
    "Native Branding भनेको तपाईंको आफ्नै नाम, लोगो र रङमा, आफ्नै वेब एड्रेसमा HostelPalika को होस्टल पोर्टल हो।",
  "Your package has the iPhone app: people put it on their iPhone from your web address, with Add to Home Screen. It is not in the App Store.":
    "तपाईंको प्याकेजमा iPhone एप छ: मान्छेले तपाईंको वेब एड्रेसबाट Add to Home Screen थिचेर यो आफ्नो iPhone मा राख्छन्। यो App Store मा हुँदैन।",
  "Your package has your own Android app on Google Play.":
    "तपाईंको प्याकेजमा Google Play मा आफ्नै Android एप छ।",
  "Your package has mail from your own domain.":
    "तपाईंको प्याकेजमा आफ्नै डोमेनबाट जाने इमेल छ।",
  "You can add a part later. We agree its price first, and you sign again.":
    "प्याकेजमा पछि पनि कुरा थप्न सकिन्छ। पहिले त्यसको मूल्य मिलाउँछौं, अनि तपाईंले फेरि साइन गर्नुहुन्छ।",
  "It is rented. The software, its design and its source code stay the property of Softmato Technology Private Limited. This agreement sells you none of them.":
    "यो भाडामा दिइन्छ। सफ्टवेयर, यसको डिजाइन र सोर्स कोड Softmato Technology Private Limited कै सम्पत्ति रहन्छ। यो एग्रिमेन्टले तीमध्ये केही पनि बेच्दैन।",
  "It sits on top of your HostelPalika plan. The plan keeps its own price, dates and agreement.":
    "यो तपाईंको HostelPalika प्लानमाथि थपिन्छ। प्लानको मूल्य, मिति र एग्रिमेन्ट छुट्टै रहन्छ।",
  "One Native Branding covers all the branches of your hostel.":
    "एउटै Native Branding ले तपाईंको होस्टलका सबै ब्रान्च समेट्छ।",
  "Every improvement we make to HostelPalika reaches you too.":
    "हामीले HostelPalika मा गरेको हरेक सुधार तपाईंकोमा पनि आउँछ।",
  "Your package does not have the iPhone app: on an iPhone, people open your portal in the browser.":
    "तपाईंको प्याकेजमा iPhone एप छैन: iPhone मा मान्छेले तपाईंको पोर्टल ब्राउजरमा खोल्छन्।",
  "Your package does not have an Android app: on an Android phone, people open your portal in the browser.":
    "तपाईंको प्याकेजमा Android एप छैन: Android फोनमा मान्छेले तपाईंको पोर्टल ब्राउजरमा खोल्छन्।",
  "Mail goes out from HostelPalika's address, with your name and logo on it.":
    "इमेल HostelPalika को एड्रेसबाट जान्छ, त्यसमा तपाईंको नाम र लोगो हुन्छ।",
  "2. What it costs":
    "२. कति पैसा लाग्छ",
  "The setup fee is Rs # paid once: half before the work starts and the rest before your branding goes live.":
    "सेटअप फी {0} हो, एक पटक मात्र तिर्ने: आधा काम सुरु हुनुअघि र बाँकी तपाईंको ब्रान्डिङ लाइभ हुनुअघि।",
  "Then you choose how long to pay for each time: Rs # for one month, Rs # for six months, or Rs # for one year.":
    "त्यसपछि हरेक पटक कति समयको तिर्ने तपाईंले छान्नुहुन्छ: एक महिनाको {0}, छ महिनाको {1}, वा एक वर्षको {2}।",
  "These prices are agreed with you. A later change to our list price does not change them.":
    "यी मूल्य तपाईंसँग मिलाइएका हुन्। पछि हाम्रो मूल्य सूची फेरिए पनि यी फेरिँदैनन्।",
  "Fees already paid are not returned, except a payment made twice or by mistake.":
    "तिरिसकेको फी फिर्ता हुँदैन। दुई पटक वा गल्तीले तिरेको भए मात्र फिर्ता हुन्छ।",
  "The setup fee is Rs # paid once: Rs # before the work starts and the rest before your branding goes live.":
    "सेटअप फी {0} हो, एक पटक मात्र तिर्ने: {1} काम सुरु हुनुअघि र बाँकी तपाईंको ब्रान्डिङ लाइभ हुनुअघि।",
  "The setup fee is Rs # paid once, before the work starts.":
    "सेटअप फी {0} हो, एक पटक मात्र, काम सुरु हुनुअघि तिर्ने।",
  "The setup fee is Rs # paid once, before your branding goes live.":
    "सेटअप फी {0} हो, एक पटक मात्र, तपाईंको ब्रान्डिङ लाइभ हुनुअघि तिर्ने।",
  "The setup fee is Rs # paid once. What is not paid of it yet is due before we start on your change.":
    "सेटअप फी {0} हो, एक पटक मात्र तिर्ने। यसमा तिर्न बाँकी जति छ, तपाईंले मागेको परिवर्तनको काम सुरु हुनुअघि तिर्नुपर्छ।",
  "When you approve it, or when those days are over, the setup fee is due. Your branding waits until it is paid, and then it goes live.":
    "तपाईंले ठिक छ भनेपछि, वा ती दिन सकिएपछि, सेटअप फी तिर्नुपर्छ। नतिरेसम्म ब्रान्डिङ रोकिएर बस्छ, तिरेपछि लाइभ हुन्छ।",
  "There is no setup fee.":
    "सेटअप फी लाग्दैन।",
  "3. Start, end and 3 days of grace":
    "३. सुरु, अन्त्य र ३ दिनको ग्रेस",
  "When it is ready, you have 3 days to try it with people you choose. If something is wrong, tell us in your portal: the days stop, we fix it free of charge, and they start again.":
    "तयार भएपछि, आफूले छानेका मान्छेसँग मिलेर चलाई हेर्न तपाईंसँग ३ दिन हुन्छ। केही मिलेन भने पोर्टलबाटै भन्नुहोस्: दिन गन्न रोकिन्छ, हामी फ्रीमा मिलाइदिन्छौं, अनि ३ दिन फेरि सुरु हुन्छ।",
  "When you approve it, or when those days are over, the rest of the setup fee is due. Your branding waits until it is paid, and then it goes live.":
    "तपाईंले ठिक छ भनेपछि, वा ती दिन सकिएपछि, सेटअप फीको बाँकी पैसा तिर्नुपर्छ। नतिरेसम्म ब्रान्डिङ रोकिएर बस्छ, तिरेपछि लाइभ हुन्छ।",
  "You have 7 days from that day to pay for the first period, and these days are part of it. If you do not pay in time, your branding is turned off until you pay.":
    "पहिलो अवधिको पैसा तिर्न त्यस दिनदेखि ७ दिन पाउनुहुन्छ, र ती दिन त्यही अवधिभित्र गनिन्छन्। समयमा तिर्नुभएन भने, नतिरेसम्म ब्रान्डिङ अफ हुन्छ।",
  "The first period starts on the day we put your branding live, when everything in your package works. If we open your portal to everybody before that day, that time is free. Periods are counted in Bikram Sambat months.":
    "प्याकेजमा भएका सबै कुरा चलेपछि हामीले तपाईंको ब्रान्डिङ लाइभ गरेको दिनदेखि पहिलो अवधि सुरु हुन्छ। त्यसअघि नै पोर्टल सबैका लागि खोल्यौं भने त्यो समय फ्री हो। अवधि विक्रम सम्बत्को महिनामा गनिन्छ।",
  "If you pay before the end, the next period starts when the old one ends, so you lose no days.":
    "सकिनुअघि नै तिर्नुभयो भने अर्को अवधि पुरानो सकिएपछि सुरु हुन्छ, त्यसैले तपाईंको कुनै दिन खेर जाँदैन।",
  "If you do not pay by the last day, your branding stays on for 3 more days. A payment in those 3 days still counts from the old end.":
    "अन्तिम दिनसम्म तिर्नुभएन भने ब्रान्डिङ थप ३ दिन चल्छ। ती ३ दिनभित्र तिरेको पैसा पनि पुरानो अन्तिम दिनदेखि नै गनिन्छ।",
  "After that your branding is Off. HostelPalika's own name and look come back everywhere. Nothing is lost: your residents, rooms, bills and logins stay as they are, and everybody keeps working at hostelpalika.com.":
    "त्यसपछि तपाईंको ब्रान्डिङ अफ हुन्छ। सबै ठाउँमा HostelPalika कै नाम र रूप फर्किन्छ। केही हराउँदैन: रेजिडेन्ट, कोठा, बिल र लगइन जस्ताको तस्तै रहन्छन्, र सबैले hostelpalika.com मा काम गरिरहन सक्छन्।",
  "Your branding returns when you pay. The new period then starts on the day you pay.":
    "पैसा तिरेपछि ब्रान्डिङ फर्किन्छ। नयाँ अवधि तिरेको दिनदेखि सुरु हुन्छ।",
  "30 days after Off, your branding has Ended. Your app then only says that you have moved, and we take it out of the store. To start again after that, the app goes through the store's review again.":
    "अफ भएको ३० दिनपछि ब्रान्डिङ सकिन्छ। त्यसपछि तपाईंको एपले तपाईं सरिसक्नुभयो भनेर मात्र देखाउँछ, र हामी एपलाई स्टोरबाट हटाउँछौं। फेरि सुरु गर्न एपले स्टोरको रिभ्यु फेरि पास गर्नुपर्छ।",
  "30 days after Off, your branding has Ended.":
    "अफ भएको ३० दिनपछि ब्रान्डिङ सकिन्छ।",
  "4. What you give us":
    "४. तपाईंले हामीलाई के दिनुहुन्छ",
  "A name, a logo and pictures that you have the right to use.":
    "तपाईंले चलाउन पाउने हक भएको नाम, लोगो र फोटो।",
  "A Google Play developer account in your own name, with us as an admin in it. You pay Google's fee for that account.":
    "तपाईंको आफ्नै नाममा Google Play डेभलपर अकाउन्ट, जसमा हामी एडमिन हुन्छौं। त्यो अकाउन्टको Google को फी तपाईंले तिर्नुहुन्छ।",
  "The DNS records we ask for, added where your domain is managed, and kept there.":
    "हामीले मागेका DNS रेकर्ड, जुन तपाईंको डोमेन म्यानेज हुने ठाउँमा राख्ने र त्यहीँ राखिरहने।",
  "If you take away our access to the store account, or remove those records, the service ends from that moment, and fees already paid are not returned.":
    "स्टोर अकाउन्टबाट हाम्रो एक्सेस हटाउनुभयो, वा ती रेकर्ड हटाउनुभयो भने त्यही बेला सेवा सकिन्छ, र तिरिसकेको फी फिर्ता हुँदैन।",
  "If you remove those records, the service ends from that moment, and fees already paid are not returned.":
    "ती रेकर्ड हटाउनुभयो भने त्यही बेला सेवा सकिन्छ, र तिरिसकेको फी फिर्ता हुँदैन।",
  "5. The app stores":
    "५. एप स्टोर",
  "Google decides whether an app is accepted. We cannot promise that it will be.":
    "एप लिने कि नलिने Google ले तय गर्छ। लिन्छ नै भनेर हामी वाचा गर्न सक्दैनौं।",
  "If your app is refused, we fix it free of charge wherever a fix exists.":
    "तपाईंको एप रिजेक्ट भयो भने, मिलाउन सकिने जति हामी फ्रीमा मिलाइदिन्छौं।",
  "An app in Apple's App Store is not part of this agreement.":
    "Apple को App Store मा एप राख्ने काम यो एग्रिमेन्टमा पर्दैन।",
  "We build your app with the name, logo, icon and colour you chose. To change one of them after that, we build it again for a fee, which we agree with you first.":
    "तपाईंले छान्नुभएको नाम, लोगो, आइकन र रङ राखेर हामी तपाईंको एप बनाउँछौं। त्यसपछि कुनै एउटा फेर्नुपरे एप फेरि बनाउनुपर्छ, र त्यसको शुल्क लाग्छ। शुल्क पहिले तपाईंसँग मिलाउँछौं।",
  "A name and icon already on a person's phone cannot be changed from our side.":
    "मान्छेको फोनमा पहिल्यै बसेको नाम र आइकन हाम्रो तर्फबाट फेर्न सकिँदैन।",
  "An app on Google Play is not part of this agreement.":
    "Google Play मा एप राख्ने काम यो एग्रिमेन्टमा पर्दैन।",
  "6. Our name stays in small places":
    "६. हाम्रो नाम साना ठाउँमा रहन्छ",
  "\"Powered by Softmato\" stays on an app's opening screen. HostelPalika is named under the login form, in About and Help, and in the last line of documents.":
    "एप खुल्दाको स्क्रिनमा \"Powered by Softmato\" रहन्छ। लगइन फर्मको तल, About र Help मा, र डकुमेन्टको अन्तिम लाइनमा HostelPalika को नाम आउँछ।",
  "7. Your data":
    "७. तपाईंको डाटा",
  "Your hostel's data belongs to your hostel. Softmato Technology Private Limited processes it for you, only to run the service, as your HostelPalika Service Agreement says.":
    "तपाईंको होस्टलको डाटा तपाईंको होस्टलकै हो। Softmato Technology Private Limited ले सेवा चलाउन मात्र तपाईंको तर्फबाट यसलाई चलाउँछ, जस्तो तपाईंको HostelPalika सर्भिस एग्रिमेन्टमा लेखिएको छ।",
  "Your own privacy page says the same.":
    "तपाईंको आफ्नै प्राइभेसी पेजमा पनि यही लेखिएको हुन्छ।",
  "8. Ending it":
    "८. अन्त्य गर्ने",
  "You can stop at any time by not renewing. We do not ask for a reason.":
    "रिन्यु नगरेर तपाईंले जहिले पनि रोक्न सक्नुहुन्छ। हामी कारण सोध्दैनौं।",
  "We may turn your branding off after telling you, if it breaks the law, another person's rights or a store's rules.":
    "यसले कानुन, अरू कसैको हक वा स्टोरको नियम तोड्यो भने, तपाईंलाई भनेर हामी ब्रान्डिङ अफ गर्न सक्छौं।",
  "Leaving HostelPalika also ends Native Branding. An unpaid setup bill is still owed. An unpaid renewal is not.":
    "HostelPalika छोड्नुभयो भने Native Branding पनि सकिन्छ। नतिरेको सेटअप बिल तिर्न बाँकी नै रहन्छ। नतिरेको रिन्युअल बिल तिर्नु पर्दैन।",
  "9. Other terms":
    "९. अरू सर्त",
  "Your HostelPalika Service Agreement also applies. Where the two differ about Native Branding, this one wins.":
    "तपाईंको HostelPalika सर्भिस एग्रिमेन्ट पनि लागू हुन्छ। Native Branding को बारेमा दुईटाको कुरा नमिले यो एग्रिमेन्ट मान्य हुन्छ।",
  "This agreement follows the laws of Nepal. We will first try to solve any disagreement by talking. If that does not work, the courts of Kathmandu decide.":
    "यो एग्रिमेन्ट नेपालको कानुनअनुसार चल्छ। कुरा नमिले पहिले बोलेर मिलाउने कोसिस गर्छौं। त्यसले भएन भने काठमाडौंको अदालतले फैसला गर्छ।",
  "10. Signing":
    "१०. साइन",
  "We made this offer in your portal, with the prices above. You accept it by drawing your signature and typing your name. We both agree this is as good as signing on paper.":
    "हामीले यो अफर माथिको मूल्यसहित तपाईंको पोर्टलमा दिएका हौं। आफ्नो सिग्नेचर कोरेर र नाम टाइप गरेर तपाईंले यसलाई मान्नुहुन्छ। यो कागजमा साइन गरेसरह हो भनेर हामी दुवै मान्छौं।",
};
