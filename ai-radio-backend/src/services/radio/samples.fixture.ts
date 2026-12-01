/** Test fixtures: the same three-sentence news paragraph written in each radio language (no digits, no names of outlets). */
export const PARAGRAPH: Record<string, string> = {
  es: 'El gobierno anunció ayer nuevas medidas para reducir el precio de la energía en todo el país. Los ciudadanos esperan que estas decisiones ayuden a las familias durante el invierno. Los expertos dicen que habrá que esperar varias semanas para ver los resultados.',
  pt: 'O governo anunciou ontem novas medidas para reduzir o preço da energia em todo o país. Os cidadãos esperam que essas decisões ajudem as famílias durante o inverno. Os especialistas dizem que será preciso esperar várias semanas para ver os resultados.',
  de: 'Die Regierung hat gestern neue Maßnahmen angekündigt, um die Energiepreise im ganzen Land zu senken. Die Bürger hoffen, dass diese Entscheidungen den Familien im Winter helfen. Fachleute sagen, dass man mehrere Wochen warten muss, bis die Ergebnisse sichtbar werden.',
  fr: "Le gouvernement a annoncé hier de nouvelles mesures pour réduire le prix de l'énergie dans tout le pays. Les citoyens espèrent que ces décisions aideront les familles pendant l'hiver. Les experts disent qu'il faudra attendre plusieurs semaines pour voir les résultats.",
  it: "Il governo ha annunciato ieri nuove misure per ridurre il prezzo dell'energia in tutto il paese. I cittadini sperano che queste decisioni aiutino le famiglie durante l'inverno. Gli esperti dicono che bisognerà aspettare diverse settimane per vedere i risultati.",
  ru: 'Правительство вчера объявило о новых мерах по снижению цен на энергию по всей стране. Граждане надеются, что эти решения помогут семьям зимой. Эксперты говорят, что придётся подождать несколько недель, чтобы увидеть результаты.',
  id: 'Pemerintah kemarin mengumumkan langkah-langkah baru untuk menurunkan harga energi di seluruh negeri. Warga berharap keputusan ini akan membantu keluarga selama musim dingin. Para ahli mengatakan perlu menunggu beberapa minggu untuk melihat hasilnya.',
  tr: 'Hükümet dün ülke genelinde enerji fiyatlarını düşürmek için yeni önlemler açıkladı. Vatandaşlar bu kararların kış boyunca ailelere yardımcı olmasını umuyor. Uzmanlar sonuçları görmek için birkaç hafta beklemek gerektiğini söylüyor.',
  hi: 'सरकार ने कल पूरे देश में ऊर्जा की कीमतें कम करने के लिए नए उपायों की घोषणा की। नागरिकों को उम्मीद है कि ये फैसले सर्दियों में परिवारों की मदद करेंगे। विशेषज्ञों का कहना है कि नतीजे देखने के लिए कई हफ्ते इंतजार करना होगा।',
  ja: '政府は昨日、全国のエネルギー価格を引き下げるための新しい対策を発表しました。市民は、この決定が冬の間に家族の助けになることを期待しています。専門家は、結果が見えるまで数週間待つ必要があると話しています。',
  ar: 'أعلنت الحكومة أمس عن إجراءات جديدة لخفض أسعار الطاقة في جميع أنحاء البلاد. ويأمل المواطنون أن تساعد هذه القرارات الأسر خلال فصل الشتاء. ويقول الخبراء إنه يجب الانتظار عدة أسابيع لرؤية النتائج.',
  vi: 'Hôm qua chính phủ đã công bố các biện pháp mới nhằm giảm giá năng lượng trên toàn quốc. Người dân hy vọng những quyết định này sẽ giúp các gia đình trong mùa đông. Các chuyên gia cho biết cần chờ vài tuần để thấy kết quả.',
  bn: 'সরকার গতকাল সারা দেশে জ্বালানির দাম কমানোর জন্য নতুন পদক্ষেপের ঘোষণা দিয়েছে। নাগরিকরা আশা করছেন এই সিদ্ধান্ত শীতকালে পরিবারগুলোকে সাহায্য করবে। বিশেষজ্ঞরা বলছেন ফলাফল দেখতে কয়েক সপ্তাহ অপেক্ষা করতে হবে।',
  ur: 'حکومت نے کل پورے ملک میں توانائی کی قیمتیں کم کرنے کے لیے نئے اقدامات کا اعلان کیا۔ شہریوں کو امید ہے کہ یہ فیصلے سردیوں میں خاندانوں کی مدد کریں گے۔ ماہرین کا کہنا ہے کہ نتائج دیکھنے کے لیے کئی ہفتے انتظار کرنا ہوگا۔',
  fil: 'Inanunsyo ng pamahalaan kahapon ang mga bagong hakbang upang bawasan ang presyo ng enerhiya sa buong bansa. Umaasa ang mga mamamayan na makakatulong ang mga desisyong ito sa mga pamilya ngayong taglamig. Sinabi ng mga eksperto na kailangang maghintay ng ilang linggo upang makita ang mga resulta.',
  sw: 'Serikali jana ilitangaza hatua mpya za kupunguza bei ya nishati nchini kote. Wananchi wanatumaini kwamba maamuzi haya yatasaidia familia wakati wa msimu wa baridi. Wataalamu wanasema inabidi kusubiri wiki kadhaa ili kuona matokeo.',
};

export const ENGLISH = 'The government announced new measures yesterday to reduce the price of energy across the whole country. Citizens hope these decisions will help families during the winter. Experts say it will take several weeks to see the results.';

const LABELS = Array.from({ length: 26 * 3 }, (_, i) => `${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);

/** A script of `turns` alternating turns in the language. Every sentence gets its own short Latin label so no two sentences are equal. */
export function makeScript(lang: string, turns = 8, paragraph = PARAGRAPH[lang]): Array<{ speaker: 'host1' | 'host2'; text: string; type: 'news' }> {
  const parts = paragraph.split(/(?<=[.!?。।۔])\s*/u).filter(Boolean);
  let k = 0;
  return Array.from({ length: turns }, (_, i) => ({
    speaker: i % 2 ? 'host2' as const : 'host1' as const,
    text: parts.map((s) => `${LABELS[k++ % LABELS.length]} ${s}`).join(' '),
    type: 'news' as const,
  }));
}
