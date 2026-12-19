/**
 * Copy of the one-off "your language is now available" push (services/languages/interest-notify.ts), keyed by the language the person asked
 * for and written IN that language, so the text itself says which language it is about. The title is "Audexa: <name of the language in itself>".
 * No inflected language name is used inside the sentence, so no grammar case can be wrong.
 * Machine-written, NOT reviewed by native speakers: have each language's line read before that language is switched on (docs/LANGUAGE_INTEREST.md).
 * English is the fallback for a language without a line.
 */
export const LANGUAGE_AVAILABLE_BODY: Record<string, string> = {
  en: 'Podcasts in this language are now available. Tap to listen.',
  cs: 'Podcasty v tomto jazyce jsou nyní k dispozici. Klepnutím si je poslechněte.',
  ro: 'Podcasturile în această limbă sunt acum disponibile. Atinge pentru a asculta.',
  sv: 'Poddar på det här språket finns nu. Tryck för att lyssna.',
  nl: 'Podcasts in deze taal zijn nu beschikbaar. Tik om te luisteren.',
  pl: 'Podcasty w tym języku są już dostępne. Dotknij, aby posłuchać.',
  ru: 'Подкасты на этом языке теперь доступны. Нажмите, чтобы послушать.',
  uk: 'Подкасти цією мовою тепер доступні. Торкніться, щоб послухати.',
  hu: 'Ezen a nyelven már elérhetők a podcastok. Koppints a meghallgatáshoz.',
  fi: 'Podcastit tällä kielellä ovat nyt saatavilla. Napauta kuunnellaksesi.',
  tr: "Bu dildeki podcast'ler artık kullanıma hazır. Dinlemek için dokun.",
  id: 'Podcast dalam bahasa ini sekarang tersedia. Ketuk untuk mendengarkan.',
  el: 'Τα podcast σε αυτή τη γλώσσα είναι πλέον διαθέσιμα. Πάτα για να ακούσεις.',
  ja: 'この言語のポッドキャストが利用できるようになりました。タップして聴いてみましょう。',
  hi: 'इस भाषा में पॉडकास्ट अब उपलब्ध हैं। सुनने के लिए टैप करें।',
  ar: 'البودكاست بهذه اللغة متاح الآن. اضغط للاستماع.',
  ca: 'Els pòdcasts en aquest idioma ja estan disponibles. Toca per escoltar.',
  hr: 'Podcasti na ovom jeziku sada su dostupni. Dodirni za slušanje.',
  ms: 'Podcast dalam bahasa ini kini tersedia. Ketik untuk mendengar.',
  no: 'Podkaster på dette språket er nå tilgjengelige. Trykk for å lytte.',
  sk: 'Podcasty v tomto jazyku sú už k dispozícii. Klepnutím si ich vypočuj.',
  sl: 'Podkasti v tem jeziku so zdaj na voljo. Tapni za poslušanje.',
  sr: 'Podkasti na ovom jeziku sada su dostupni. Dodirni da poslušaš.',
  th: 'พอดแคสต์ภาษานี้พร้อมให้ฟังแล้ว แตะเพื่อฟัง',
  vi: 'Podcast bằng ngôn ngữ này đã có. Chạm để nghe.',
  zh: '这种语言的播客现已上线。点按即可收听。',
  ko: '이 언어의 팟캐스트를 이제 들을 수 있어요. 탭해서 들어 보세요.',
  fil: 'Available na ngayon ang mga podcast sa wikang ito. I-tap para makinig.',
};

/** Names of the two "coming soon" languages that have no registry entry yet (the registry carries the others' native names). */
export const EXTRA_NATIVE_NAMES: Record<string, string> = { ko: '한국어', fil: 'Tagalog' };
