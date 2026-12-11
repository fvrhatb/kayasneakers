# Kaya Sneakers mağaza planı

8 Aralık 2026 · Bu belge geliştirme kapsamını ve kabul ölçütlerini tanımlar. Kalıcı çalışma kuralları [AGENTS.md](AGENTS.md) dosyasındadır.

Sepet aşamasında süre 15 dakika olarak uygulanır. Müşteri sepetinden rezervasyonu başlatır. Fiziksel stok aynı kalır, satılabilir adet aktif rezervasyonlar düşülerek hesaplanır. Ödeme başlangıcı rezervasyona bağlı tek bir referans üretir. Doğrulanmış başarı bildirimi rezervasyonu siparişe ve stok hareketine dönüştürür. Aynı referans yeniden bildirildiğinde önceki sonuç döner. Sağlayıcı henüz seçilmediği için test ödemesi yerel yönetim panelinde mağaza sahibi tarafından veya imzalı test bildirimi ile onaylanabilir. Yönetim paneli ödemedeki kayıtlı tutarı kullanır ve rezervasyon süresi dolduğunda stok yeniden kontrol edilir. Mağazanın kargo ücreti test ödemesine ve siparişe yansır.

Mağaza sahibi yerel panelde bekleyen test ödemesini reddedebilir ve müşterinin göreceği bir neden ekleyebilir. Ret, yalnız o ödemenin rezervasyonunu kaldırır ve ürünleri sepette bırakır. Müşteri ödeme durumunda ve test bildiriminde sonucu ve yazılmışsa ret nedenini görür. Sepetinden yeni bir deneme başlatabilir. Her reddedilen test ödemesi için bir bildirim kuyruğa alınır.

İlk kargo akışında sipariş başına tek gönderi bilgisi tutulur. Yönetici firma ve takip kodunu elle girer, hazırlık, kargoya veriliş ve teslim durumunu günceller. Müşteri bilgiyi hesabında ve kargo bildiriminde görür. Eski misafir siparişleri, siparişi başlatan tarayıcıdaki durum bağlantısından takip edilebilir. Otomatik taşıyıcı sorgusu ayrı bir entegrasyondur.

İlk iade ve değişim akışı ödenmiş ve teslim edilmiş siparişlerde ürün satırı ile adet üzerinden ilerler. Yönetici karar, teslim alma, tekrar stoğa giriş ve sonuç işlemlerini ayrı kaydeder. Para iadesi, dışarıda tamamlanan işlemin tutarıyla kayda alınır. Numara değişimi sevkinde yeni SKU'nun satılabilir stoğu tekrar denetlenir ve müşteriye yeni kargo bilgileri gösterilir.

Yönetim → Kargo ve teslimat bölümünde standart ücret ve isteğe bağlı ücretsiz kargo limiti belirlenir. Limit ürünlerin ara toplamına uygulanır ve eşit tutar ücretsiz kargoya hak kazanır. Sepet kargo bedelini ve limite kalan tutarı gösterir. Ödeme başlatılmadan önce sunucu güncel kuralı doğrular. Başlatılmış ödeme ve siparişte o işleme kaydedilen kargo bedeli korunur.

Sipariş onayı, kargo takibi ve iade/değişim kararı veya tamamlanması için bildirim kaydı ilgili işlemle aynı veritabanı işlemi içinde oluşur. Panelde gönderim durumları, başarısız gönderimi yeniden deneme ve yalnızca yerelde mesaj önizlemesi bulunur. cPanel'de SMTP gönderimi zamanlanmış bir komutla yürür. [Gönderim kurulumu](README.md#sipariş-e-postaları)

Yerel SMTP testinde tek bir posta kutusu tanımlanır. Ödeme veya sipariş adresi bu kutuyla eşleştiğinde e-posta test işaretiyle gönderilir. Diğer bildirimler yönetim panelinde önizlenir.

## Mağazanın ilk sürümü

Kopwear, Ferhat'ın verdiği çok markalı sneaker mağazası referansıdır. Referans vitrinin güncel ekranları doğrulanamadı. Tasarımın çıkış noktası Kaya maskotu, ürün fotoğrafları ve müşterinin kendi numarasında bulabileceği ayakkabılardır. İlk sürümde ayakkabı satılır. Nike, adidas ve Vans örnek markalardır. Satılacak modeller ve kullanılacak ürün görselleri mağazadan gelir.

Türkçe vitrin, TL fiyat ve mobil öncelikli tasarım kullanılır. Misafirler sepete ürün ekleyebilir ve favori kaydedebilir. Yeni siparişler hesaba giriş yapıldıktan sonra oluşturulur. Renkler arasında gezinmek, numarayı seçmek, toplam maliyeti görmek ve siparişi takip etmek telefon ekranında kolay olmalı. Çanta ve çorap için şimdiden genel ürün tipi ve seçenek yapısı kurulur. Bu ürünlere ait boş menü veya sayfa yayımlanmaz.

## Sayfalar ve müşteri yolculuğu

Mağazanın üst menüsünde her sayfadan erişilen ürün araması, katalog, markalar, hesap ve sepet bulunur. Footer sipariş takibi, kargo ve teslimat, iade ve değişim yollarını ayrı ayrı gösterir. Ayakkabılar listesi kısa bir kapak ve kategori bağlantılarıyla açılır. Kategori değişince diğer seçimler ve sıralama korunur, liste ilk sayfaya döner. Ayakkabılar listesi masaüstünde sol filtre sütunu, mobilde klavyeyle kapatılabilen filtre paneli kullanır. Sonuç sayısı, sıralama ve kaldırılabilir seçimler ürün listesinin üstündedir. Aynı gruptaki birden fazla seçenek birlikte seçilebilir. Renk, numara ve satılabilir adet aynı SKU üzerinden değerlendirilir.

Ana sayfa tam genişlikte sneaker fotoğrafı ve alışveriş bağlantılarıyla açılır. Hallet referansından sıcak renkler, açık zemin ve geometrik tipografi alınır. Ürün ve fiyat kartları açılışın hemen ardından gelir. Kategori ve marka kartları yayındaki ürünleri sayar ve Ayakkabılar sayfasında ilgili filtreyi açar. Marka kartları, yönetim panelinden atanabilen logoları gösterir. Logo atanmış bir marka, ürünü yayımlanmadan önce de bulunabilir. Katalog aramasında seçili marka korunur. Yönetici kategori oluşturup ürünlere atayabilir. Yeni gelenler ilk yayın tarihine göre sıralanır. Tarihi kaydedilmeden yayımlanmış eski ürünler kendi aralarında ürün numarasına göre sıralanır.

| Alan | Müşteri ne yapar? | İçeriğin sahibi |
| --- | --- | --- |
| Ana sayfa | Öne çıkan ayakkabıları, yeni gelenleri ve markaları görür. Mobil menüden kataloğa gider. | Yönetici vitrin bölümlerini seçer, sıralar ve yayına alır. |
| Ayakkabılar, marka ve arama | Marka, renk, numara, fiyat ve bulunabilirlikle filtreler. Numara filtresi yalnızca o numarası satışa açık sonuçları getirir. Boş sonuçta filtreleri kaldırabilir. | Katalog, SKU ve stok kayıtları |
| Ürün | Modelin seçilen renk fotoğraflarını, kullanılabilir numaralarını, beden rehberini, fiyatını, teslimat ve iade özetini görür. Tükenen numarayı sepete ekleyemez. | Ürün, varyant ve mağaza politikaları |
| Sepet ve ödeme | Ürün fotoğrafını, rengini, numarasını ve satır tutarını görür. Adedi düğmelerle ya da formdan değiştirir, ürünü satırdan kaldırır. Ödemede kayıtlı adresini seçer veya yeni adres ekler. Aynı adresi fatura için de kullanabilir. Sipariş özeti ara toplamı, rezervasyonu ve etkin ödeme akışındaki toplamı gösterir. Ödeme başarılı, reddedilmiş ve bekliyor durumlarının her birinde sonraki adımı bilir. | Sunucuda yeniden hesaplanan sepet, kişiye ait kayıtlı adresler, siparişteki adres kopyası ve ödeme durumu |
| Hesabım | Kayıt, giriş, tek kullanımlık parola sıfırlama, son siparişler, favoriler, adres defteri, profil, sipariş geçmişi, ayrıntı, kargo takibi ve iade/değişim talebi. | Müşteri yalnızca kendi kayıtlarına erişir. |
| Misafir sepeti ve favoriler | Misafirken ürün ekler ve favori kaydeder. Ödemeye geçerken e-posta veya Google ile hesabına giriş yapar. | Tarayıcı çereziyle tutulan geçici kayıtlar girişte hesaba aktarılır. |
| Yardım ve mağaza bilgileri | Beden ölçümü, teslimat, iade/değişim, iletişim, satıcı bilgileri, gizlilik ve satış koşullarına ulaşır. | Yönetici metinleri sürümler ve yayımlar. |

Ödemeye giriş için başlatılan oturum açma tamamlandığında misafir sepeti ve favorileri hesaba alınır. Ürünlerin güncel stoğu kontrol edilir ve uygunsa süreli rezervasyon açılıp ödeme ekranına geçilir. Stok yetersizse birleşmiş sepet açılır. Eski misafir adresleri de oturum açan hesaba aktarılır.

Ödeme ekranındaki adres ekleme alanı kapalı başlar. Kayıtlı adresler hesaba bağlıdır. İl, ilçe, mahalle/köy ve cadde/sokak seçenekleri yerel MySQL'deki sürümlenmiş referans verisinden kademeli gelir. Sistemde varsa kapı numarası listelenir. Eksik sokak ve kapı bilgisi elle girilebilir. Siparişin adres kopyası sonradan adres defterindeki değişikliklerden etkilenmez.

Ödeme durumu sayfasında sonuç ve müşterinin sonraki adımı ilk kartta görünür. Sipariş özeti, ödeme sırasında kaydedilen ürünleri ve tutarları kullanır. Sipariş oluştuğunda teslimat, fatura, kargo ve uygun iade seçenekleri aynı ekranda gösterilir.

Hesabım sayfasında e-posta ile giriş, kayıt ve Google girişi bulunur. Google kimliği doğrulanmış sabit kullanıcı kimliğiyle eşleştirilir. Parolayla oluşturulan müşteri hesabına Google bağlantısını müşteri oturum açtıktan sonra profilinden kurar. Mağaza sahibi rolü verilen mevcut hesap, önceden bağlanmış Google kimliğiyle giriş yapmaya devam eder. Sahip hesapları için yeni Google bağlantısı kurulmaz. Google dönüş adresleri ve cPanel ortam değişkenleri README'de belgelenir.

**Profil ve giriş → İki adımlı doğrulama** ayarı doğrulanmış posta adresi gerektirir. Açma ve kapatma, bu adrese gönderilen kodla onaylanır ve bu tarayıcının oturumu yenilenirken diğer açık oturumlar kapatılır. Ayar açıkken parola ve Google girişlerinde 10 dakika geçerli, altı basamaklı ve tek kullanımlık e-posta kodu gerekir. Bir kod için beş hatalı denemeye izin verilir.

Doğrulama kodlarının gönderildiği adresi değiştirmek için iki adımlı doğrulama önce mevcut posta kutusuna gönderilen kodla kapatılır. Yeni adres doğrulanınca ayar tekrar açılabilir.

Mağaza sahibinin üst menüsünde Hesabım açılır menüsü Profilim ve Yönetim Paneli bağlantılarını gösterir. Müşteriler ve ziyaretçiler Hesabım sayfasını doğrudan açar. Yönetim rotalarında mağaza sahibi yetkisi sunucuda denetlenir.

**Şifremi unuttum** işlemi parolalı hesabın adresine 30 dakika geçerli, tek kullanımlık bağlantı gönderir. İstek ekranı e-posta adresinin kayıt durumunu açıklamaz. Yeni parola kaydedilince eski oturumlar kapatılır ve müşteri giriş ekranına yönlendirilir.

Parolalı hesaplar Hesabım menüsündeki **Şifre değiştir** formundan mevcut şifreyi girerek yeni şifre belirler. Başarılı değişiklikte kullanıcının bu tarayıcıdaki oturumu yenilenir, diğer oturumları ve bekleyen şifre sıfırlama bağlantısı iptal edilir. Yalnızca Google ile giriş yapan hesaplar şifrelerini Google hesabından yönetir.

**E-posta değiştir** formu mevcut şifreyi doğruladıktan sonra yeni adrese bir saat geçerli, tek kullanımlık bağlantı gönderir. İsteği açan hesap bağlantıyı onaylayınca yeni adresi doğrulanmış olarak kullanmaya başlar. Bu tarayıcıdaki oturum yenilenir. Diğer oturumlar ve eski adrese bağlı doğrulama ile parola sıfırlama bağlantıları iptal edilir. Bağlı Google girişi sağlayıcının sabit kimlik bilgisiyle eşleşir. Önceki siparişlerin alıcı bilgileri kendi kayıtlarında saklanır.

**Hesabım → Aktif oturumlar** açık oturumların tarayıcı ve işletim sistemi etiketini, giriş zamanını, yaklaşık son etkinliği ve bitiş zamanını İstanbul saatiyle gösterir. Etiket tarayıcının bildirdiği bilgilerden oluşur. Etkinlik kaydı en sık 15 dakikada bir yenilenir. Müşteri oturumlarını tek tek kapatabilir veya kullandığı cihazın oturumunu açık tutarak diğer tüm oturumlarını kapatabilir. Mevcut oturum kapatılırsa giriş ekranı açılır.

Parolayla veya Google ile yeni bir tarayıcıdan başarılı giriş yapıldığında doğrulanmış hesap adresine bildirim kuyruğa alınır. E-postada tarayıcı, işletim sistemi, İstanbul saatiyle giriş zamanı ve aktif oturumlar bağlantısı bulunur. Tarayıcı, 180 gün geçerli ayrı bir çerezle tanınır. Çerezin silinmesi veya gizli pencere yeni tarayıcı olarak değerlendirilir.

Yeni cihaz e-postasındaki **Bu giriş bana ait değil** bağlantısı, doğrulanmış posta kutusuna gönderilen yedi gün geçerli tek kullanımlık bir kodla onay ekranı açar. Açık onay bildirime konu olan oturumu kapatır, cihazı hesabın tanınan tarayıcılarından çıkarır ve şifre sıfırlamaya yönlendirir.

Giriş yapan müşteri Hesabım özetinde son siparişleri, favori sayısını ve kayıtlı adres sayısını görür. Ürün detayından eklenen favoriler hesapta saklanır. Yayındaki favoriler ürün fotoğrafı, fiyatı ve bağlantısıyla listelenir. Hesaptan eklenen veya düzenlenen adresler ödeme ekranındaki adres seçiminde görünür. Önceden kaydedilmiş açık adresler metin olarak düzenlenebilir.

Siparişlerim kartlarında ödeme ve gönderi durumları ayrı gösterilir. Kargo firması ve takip kodu girilmişse listeden siparişin kargo bölümüne geçilir. Sipariş ayrıntısındaki aşamalar ve tarihler kayıtlı gönderi bilgilerine dayanır. Ödenmiş ve teslim edilmiş siparişlerde ürün bazında ücret iadesi veya numara değişimi talebi açılır. Müşteri önceki taleplerini ve varsa değişim gönderisini aynı sayfada izler.

Ürün detayı kapak fotoğrafını ve panelden sıralanan farklı açıları galeride gösterir. Ek fotoğraflara alternatif metin ve isteğe bağlı ürün rengi eklenebilir. Numara seçimi tek gruptadır ve tek sepet düğmesi seçili SKU'yu gönderir. Yarım ve kesirli etiketler (ör. 42,5 ve 42⅔) desteklenir. Renk ve stok durumu yazıyla da belirtilir. Mobilde klavye ile numara seçimi, form hata mesajları, yükleniyor, boş sonuç, tükenmiş stok ve bağlantı hatası ayrıca kontrol edilir.

Müşteri, hesabına ait ödenmiş ve teslim edilmiş bir siparişteki ürüne 1–5 puan verir, Dar, Tam veya Geniş kalıp seçer ve isteğe bağlı yorum yazar. Satın alma doğrulaması eski siparişlerde ödeme kaleminde saklanan ürün kimliğini de kullanır. Her müşteri bir ürüne tek değerlendirme ekler ve bunu güncelleyebilir. Ürün detayında görünür kayıtların puan ortalaması ve kalıp dağılımı, alıcı adı veya e-posta adresi gösterilmeden yayımlanır. Mağaza sahibi Yönetim → Ürün yorumları bölümünden değerlendirmelerin görünürlüğünü yönetebilir.

Müşteri değerlendirmesine en fazla 2 MB boyutunda bir JPEG, PNG veya WebP fotoğrafı ekleyebilir, değiştirebilir veya kaldırabilir. Fotoğraflı değerlendirme mağaza sahibi onaylayana kadar ürün detayında, puan ortalamasında ve kalıp dağılımında görünmez. Panelden fotoğraf açılır ve değerlendirme onaylanır veya reddedilir. Müşteri bekleyen ya da reddedilen durumu kendi ürün ekranında görür. Fotoğraflı yorumun içeriği değişince yeniden onaya gider. İnceleme süren veya gizli yorumun fotoğrafını yorum sahibi ve mağaza sahibi açabilir.

Her ret kararı yorumun o sürümü için bir e-posta kaydı oluşturur. E-posta ret nedenini ve girişten sonra yorumun düzenleme formunu açan bağlantıyı içerir. Müşteri yorumuna yeni bir sürüm gönderdiğinde bekleyen eski ret bildirimi geçersiz olur.

Ret sırasında mağaza sahibi 1–500 karakterlik bir neden yazar. Ret nedeni yönetim panelinde ve yorum sahibinin ürün ekranında görünür. Müşteri değerlendirmesini düzenleyip tekrar onaya gönderdiğinde önceki neden yeni sürümden kaldırılır.

Stok bildirimi seçilen renk ve numaraya bağlıdır. Misafir seçimin ardından girişe gider ve ürün ekranına aynı seçimle döner. Stok bildirimi oluşturmak için hesap e-postası doğrulanır. Parolalı kayıtta tek kullanımlık, 24 saatlik bağlantı sıraya alınır. Eski parolalı hesaplar profilden bağlantı isteyebilir, bağlı Google hesabının doğrulanmış e-posta bilgisi kullanılır. Ürün ekranından başlatılan doğrulama, müşteri seçtiği renk ve numaraya geri döner. Hesap sahibi bekleyen isteğini iptal edebilir. Satılabilir stok açıldığında mevcut zamanlanmış e-posta görevi hesabın e-posta adresine bir bildirim gönderir. Yönetim paneli kuyruk durumunu gösterir ve başarısız kaydın yeniden denenmesini sağlar.

## Yönetim paneli

| Ekran | Kod açmadan yapılacak iş | Kabul örneği |
| --- | --- | --- |
| Özet | Yeni sipariş, bekleyen ödeme, düşük stok ve açık iade listesine geçiş | Düşük stok uyarısından doğrudan ilgili numara açılır. |
| Katalog ve medya | Marka, kategori, ürün tipi, özellik, model, renk, numara, SKU, fotoğraf, rehber, fiyat ve kampanyalı fiyat yönetimi. Taslak, önizleme, yayın ve arşiv. | Yönetici yeni bir markanın iki renkli modelini ekler. Yalnızca yayınladığı renkler görünür. |
| Stok | SKU bazında giriş, düzeltme, sebep, hareket geçmişi, düşük stok sınırı ve toplu numara girişi | Son çift satıldığında o numara kapanır, diğer numaralar açık kalır. |
| Sipariş ve kargo | Sipariş arama, ödeme ve hazırlık durumlarını ayrı izleme, paketleme, kargo firması, takip kodu, bildirim ve iptal | Takip kodu kaydedildiğinde müşteri hesabında görünür ve bildirim gönderimi kayda alınır. |
| İade ve değişim | Ürün satırı ve adet bazında talep, neden, teslim alma, inceleme, ücret iadesi veya yeni numara sevki | Para iadesi ve yeniden satılabilir stok girişi ayrı kararlar olarak kaydedilir. |
| Müşteriler ve personel | Yetkiye göre müşteri/sipariş görüntüleme, personel daveti, rol ve işlem geçmişi | Depo görevlisi kargo girebilir, ödeme ayarlarını değiştiremez. |
| Vitrin ve içerik | Ana sayfa, menü, koleksiyon sırası, banner, maskot, beden rehberi, SSS, iletişim ve politika sayfaları | Yönetici bir kampanyayı zamanlar, önizler ve yayından kaldırır. |
| Kampanya ve ayarlar | Kupon kuralı ve tarihleri, kargo ücret/eşik kuralları, mağaza bilgileri, bildirim şablonları ve hazır entegrasyonların işletme seçenekleri | Kargo eşiği değişince yeni sepetler yeni kuralı kullanır; tamamlanmış siparişin toplamı korunur. |
| SEO ve raporlar | Başlık, açıklama, adres kısaltması (slug), sosyal görsel, eski URL yönlendirmesi, sipariş/stok raporları | Ürün adresi değişince eski bağlantı 301 ile yeni adrese gider. |

Panelde sahip, katalog, sipariş/depo ve destek rolleri planlanır. Her işlemde sunucu rolü denetler. Fiyat, stok, iade ve yetki değişiklikleri zaman ve personel bilgisiyle kaydedilir. Anahtar ve parolalar cPanel ortam ayarlarında yönetilir. Mevcut sağlayıcıyla günlük operasyon panelden yürür; yeni bir ödeme veya kargo sağlayıcısı eklemek ayrı entegrasyon çalışmasıdır.

**Yönetim → Yöneticiler** bölümünde mağaza sahibi, doğrulanmış e-posta adresine sahip bir müşteri hesabına yönetici yetkisi verir veya bir yöneticiyi müşteri rolüne döndürür. Hedef hesabın açık oturumları kapanır. Sahip rolleri ve kişinin kendi rolü panelden değiştirilemez. Yetki değişiklikleri işlem geçmişine kaydedilir.

**Yönetim → İşlem geçmişi** ürün fiyatı, stok ve sipariş durumu değişikliklerini eski ve yeni değerleriyle gösterir. Fiyat ve sipariş durumu kayıtları ilgili güncellemeyle aynı veritabanı işlemi içinde oluşturulur. Yeni stok hareketlerinde işlem anındaki ürün ve varyant bilgisi saklanır. Daha önce kaydedilen stok hareketleri mevcut ürün bilgileriyle görünür. Mağaza sahibi işlemi yapan kişi, ürün, SKU veya sipariş numarasıyla arayabilir ve işlem türüne göre filtreleyebilir.

İşlem geçmişi başlangıç ve bitiş günlerini İstanbul saatine göre kapsar. Tarih alanlarından biri boşsa kalan sınır uygulanır. Tarih aralığı arama, işlem türü ve sayfalama ile birlikte korunur.

Yönetim özeti hazırlanacak ödenmiş siparişleri, açık iade ve değişimleri, ödeme incelemelerini ve düşük stoklu numaraları sayar. Özet stok satırı üründeki ilgili numaranın düzenleme formunu açar.

Yönetim → Satış ve stok raporları varsayılan olarak İstanbul saatine göre son 30 günü gösterir. Başlangıç ve bitiş günleri rapora dahildir. Onaylı siparişler tahsilat tarihiyle, tamamlanmış ücret iadeleri kayıt tarihiyle sayılır. En çok satan modeller satış adedine göre sıralanır ve ürün indirimleri satır toplamına yansır. Tarih aralığındaki stok giriş ve çıkışları güncel fiziksel, ayrılan ve satılabilir stoktan ayrı gösterilir.

Bugün, son 7 gün ve son 30 gün kısayolları rapor dönemini seçer. Günlük satış ve iade dökümü yalnızca işlem olan İstanbul takvim günlerini listeler. Günlük sayfalama seçili dönemi ve dönem toplamlarını korur.

Günlük satış ve iade grafiği seçilen dönemin tamamında bu iki tutarı aynı TL ölçeğinde gösterir. İşlem olmayan günler sıfır değerle işaretlenir. İncelenen gün değiştirilerek satış ve iade tutarları okunabilir.

Excel indir seçilen tarih aralığının satış, iade, en çok satan 10 ürün ve tüm stok hareketlerini dört ayrı çalışma sayfasına çıkarır. Dosyada yönetim raporunun İstanbul tarih sınırları kullanılır ve zaman ile tutar hücreleri Excel'de sıralanabilir. İndirme yalnızca mağaza sahibine açıktır.

Yönetim → Düşük stok, aktif rezervasyonlar düşüldükten sonra en fazla iki çift satılabilir stoğu kalan yayındaki varyantları gösterir. Model adı veya SKU ile numara filtresi birlikte çalışır. Her satırdan fiziksel stok ve değişiklik nedeni kaydedilir. Ayrılan çiftler korunur ve hareketi yapan hesap kayda alınır. Eşzamanlı değişiklikte satırın güncel stoğu gösterilir. Numara listeden çıktıysa ürün detayına bağlantı verilir.

Yönetim → Ürünler bölümünde model, marka ve SKU ile arama ve yayın durumuna göre filtreleme yapılır. Yeni ürün taslak olarak açılır. Kalıcı adres elle girilmezse model adından türetilir. Ürün ve fiyat, kapak ve galeri fotoğrafları ve renk-numara stokları aynı düzenleme ekranından yönetilir. Görsel yükleme önizleme verir, görsel bağlantısı ilgili form kaydedildiğinde ürüne atanır. Stokta fiziksel, ayrılan ve satılabilir adet ayrı gösterilir. Mevcut varyantın stok değişikliği neden ve işlemi yapan hesapla kayda alınır. Marka ve kategori işlemleri kendi menüsündedir.

Yönetim → Marka ve kategori, her kayda bağlı ürün sayısını gösterir. Yönetici yeni marka oluştururken logo yükleyebilir, var olan logoyu değiştirebilir veya kaldırabilir. Yüklenen logo kaydetmeden önce önizlenir. Kategori oluşturulurken kalıcı adres boşsa adından türetilir. Daha sonra kategori adı düzenlenebilir. Mevcut adres ve ürün bağlantıları korunur.

Yönetim → Medya, uygulamanın medya dizinine yüklenmiş görselleri listeler. Yönetici JPEG, PNG ve WebP dosyalarını yükler, önizler ve ürün veya marka formuna yapıştırmak için bağlantısını kopyalar. Silme onayla yapılır. Ürün kapağında, galeride veya marka logosunda kayıtlı dosyalar korunur. Bu kontrol, aynı dosyaya yeni bir bağlantı kaydedildiğinde de geçerlidir.

Yönetim → Vitrin ayarları üç bannerı, sekize kadar öne çıkan ürünü ve altı kategori önceliğini tek kayıtta yayımlar. İlk banner açılışta, diğerleri ürünlerden önce görünür. Bannerlar boşsa varsayılan açılış bannerı gösterilir. Öne çıkanlar seçilen sırayla yayımlanır ve yalnızca yayındaki ürünleri içerir. Kategori önceliğinden sonra yayında ürünü olan diğer kategoriler alfabetik sırayla eklenir. Vitrinde kayıtlı görseller Medya kütüphanesinden silinemez.

Yönetim → Siparişler bölümünde sipariş numarası, müşteri adı, siparişteki e-posta veya takip koduyla arama yapılabilir. Ödeme durumu ve gönderi durumu birlikte filtrelenebilir. Filtreler sayfalama, sipariş ayrıntısı ve kargo güncellemesi boyunca korunur. Yetkili mağaza sahibi siparişin mevcut durumuna göre kargo firması ve takip kodu girer. Kaydedilen bilgi müşterinin sipariş ekranında görünür.

**Yönetim → Müşteriler** bölümünde mağaza sahibi müşteri adı veya e-posta adresiyle arama yapabilir. Müşteri detayında hesaba bağlı siparişler ile iade ve değişim talepleri aynı sayfada, kendi sayfalandırmalarıyla görüntülenir. Geçmiş kayıtlar hesap kimliğiyle eşleşir. Mağaza sahibi yazar ve kayıt zamanı içeren destek notu ekleyebilir. İç notlar yalnızca yönetim panelinde görünür.

Mağaza sahibi destek notunu düzenleyebilir veya ayrı bir onayla silebilir. Önemli notları sabitleyebilir ve sabitlemeyi kaldırabilir. Sabitlenen notlar en üstte, en son sabitlenen önce olacak şekilde görünür. Sabitleme kaldırılınca not normal kayıt sırasına döner. Eşzamanlı düzenlemede eski form yeni metnin üzerine yazamaz. Silme not metnini kaldırır ve eski ekleme isteğinin aynı notu geri getirmesini engeller.

Yönetim → Ödeme incelemeleri, incelemeye düşen ödemelerle açılır. Bekleyen, ödenen, reddedilen ve iptal edilen ödeme kayıtları durum filtresiyle görülebilir. Filtre ve sayfa bilgisi ayrıntıdan listeye dönüşte korunur. Ayrıntı, varsa kayıtlı inceleme nedenini, beklenen ve bildirilen tutar ile para birimini, bildirim sonucunu ve ödeme kalemlerini gösterir. Ödemeye bağlı sipariş varsa yönetim ayrıntısına bağlantı verilir.

Yönetim → İade ve değişim listesi açık taleplerle açılır. Talepler durumlarına göre filtrelenir ve seçilen durum ayrıntıya geçiş, işlem kaydı ve listeye dönüş boyunca korunur. Ayrıntıda talep nedeni, ürün ve sipariş bilgileri, mevcut işlemler ve karar geçmişi görülür. Yetkili mağaza sahibi talebi onaylayabilir veya ret nedeni yazarak reddedebilir. Karar ve müşteriyle paylaşılan not sipariş ekranına yansır.

## Veri, stok ve ödeme

Yönetim → Kupon ve kampanyalar bölümünde sabit TL veya yüzde indirimi, minimum ürün ara toplamı, İstanbul saatine göre başlama ve bitiş ile kullanım durumu belirlenir. Sepet tek kupon tutar. Ücretsiz kargo limiti indirim öncesi ürün ara toplamına uygulanır. Kupon ödeme başlamadan önce tekrar doğrulanır; başlatılan ödeme ve sipariş kendi indirimini saklar. İadelerde sipariş satırına dağıtılan indirim dikkate alınır.

Toplam ve hesap başına kupon limitleri boş bırakılabilir. Kullanım hakkı ödeme başlangıcında ayrılır ve stok rezervasyonu sona erene kadar korunur. Sınır değişiklikleri yeni ödemelere uygulanır. Başarılı ödeme hakkı kullanır ve panel sayacına yansır. Geç onayda hak kalmadıysa ödeme incelemeye yönlendirilir. İade kullanım sayısını düşürmez.

Kupon panelinde birden fazla marka, kategori ve ürün seçilebilir. Ürün araması katalogdan yapılır. Ürün seçimi o modelin tüm renk ve numaralarını kapsar. Boş grup sınırsızdır ve ürün dolu grupların her birine uymalıdır. Minimum sepet tutarı ile indirim yalnız kupona uygun ürünler üzerinden hesaplanır. Sepet ve ödeme indirimi ilgili satırlarda gösterir. Ödeme başlangıcında dağılım kaydedilir ve sipariş ile iadeye aktarılır.

Otomatik kampanya kuponla aynı tarih, limit ve ürün kapsamı kurallarını kullanır. Sepet, kod girişi olmadan en yüksek uygun indirimi uygular. Eşit tutarda önce oluşturulan kampanya tercih edilir. Geçerli manuel kupon uygulandığında sepette tek indirim kalır. Ödemede seçilen kampanya ve satır dağılımı saklanır.

Otomatik X al Y öde kampanyasında tamamlanan her grup için X − Y adet ücretsiz olur. Sepette uygun ürünlerin en ucuz adetleri seçilir. İndirim yalnız bu ürün satırlarına kaydedilir. Bir sipariş birden çok grup içerse de kampanya kullanım sayacı bir artar.

Yayındaki adet kampanyaları uygun ve satışta olan ürün kartında görünür. Sepet, uygulanacak indirim yoksa uygun ürün içeren en yakın adet kampanyasında kalan çift sayısını ve varsa sepet alt sınırına kalan tutarı gösterir. İndirim uygulandığında ücretsiz çift sayısı ilgili ürün satırında görünür ve bekleyen ödemede kayıtlı kalır.

Ürün kartındaki kampanya etiketi ve sepetteki Kampanyalı ürünleri gör bağlantısı aynı kampanyanın stoktaki uygun modellerini listeler. Katalog filtreleri, sıralama ve sayfalama kampanya kapsamını korur. Süresi biten veya kullanıma kapatılan kampanya bağlantısı alışverişe dönüş yolu gösterir.

- **Katalog.** Marka → model → renk/numara seçimi → benzersiz SKU. Kategori ve ürün tipi ayrı alanlardır. Tipin seçenekleri panelden tanımlanabilir. Stok miktarı, aktiflik, görseller ve fiyat için ürün ile varyant arasındaki öncelik açıkça tanımlanır. Fiyatlarda sabit hassasiyet, para biriminde açık kod kullanılır.
- **Satış.** Sepet, sipariş, sipariş satırı, teslimat/fatura adresi kopyası, indirim ve kargo tutarı ayrı izlenir. Sipariş anındaki ürün adı, SKU, seçilen numara ve fiyat saklanır. Sonraki katalog veya adres değişikliği eski siparişi değiştirmez.
- **Son çift.** Ödeme başlarken veritabanı işlemi içinde süreli stok rezervasyonu oluşturulur. Onayda satışa dönüştürülür; ret, iptal veya süre aşımında bir kez serbest bırakılır. Süresi geçmiş rezervasyonlar yeni stok talebinde de dikkate alınır. Ödeme geç gelirse stok tekrar doğrulanır; karşılanamayan tahsilat iade/inceleme kuyruğuna alınır.
- **Ödeme.** Sağlayıcı seçilince barındırılan ödeme ekranı veya sağlayıcının güvenli bileşeni kullanılır. Kart verisi uygulamada tutulmaz. Tarayıcının dönüş ekranı tek başına siparişi ödenmiş yapamaz. İmzalı sunucu bildirimi, tutar, para birimi ve sipariş eşleşmesi doğrulanır. Tekrar gelen bildirim tek sonuç üretir.
- **İşletim.** Müşteriler, adresler, oturumlar, personel rolleri, stok hareketleri, rezervasyonlar, ödeme denemeleri, iadeler, gönderiler, bildirim kayıtları, mağaza ayarları ve içerik sürümleri ayrı sorumluluklardır. Başarısız bildirimin yeniden denenmesi siparişin tekrar işlenmesine yol açmaz.

## Temiz SQL ve GitHub teslimi

| Dosya veya işlem | Kural |
| --- | --- |
| `database/schema.sql` | İlk veritabanı işiyle açılır. GitHub'dan indirilen tek dosya, cPanel'de seçilmiş boş MySQL veritabanına phpMyAdmin ile aktarılır. Hesaba özel DB adı, kullanıcı, parola, sunucu adresi, örnek ürün veya eski veri içermez. |
| `database/migrations/` | Her yapısal değişikliğe sıralı SQL ve aynı değişiklikte güncel temiz şema eşlik eder. Geçmiş geçişler yayımlandıktan sonra değiştirilmez. |
| Mevcut kurulum | Uygulanan sürümler kaydedilir. Geçiş öncesi özel yedek alınır. Yarım kalan adımın kontrolü ve kurtarma yöntemi açıklanır. Çalışan mağazaya temiz kurulum SQL'i uygulanmaz. |
| Özel işletme yedeği | Gerçek kayıtlar ve medya erişimi sınırlı, Git dışında bir konumda yedeklenir. Geri yükleme ayrı bir ortamda denenir. |
| Sürüm kabulü | Boş içe aktarma ile önceki sürümden yükseltmenin tablo, indeks ve kısıtları karşılaştırılır. Müşteri, ürün, sipariş ve personel tablolarında sıfır işletme kaydı doğrulanır. İlk yönetici özel, tek kullanımlık kurulum işlemiyle açılır. |

Geçiş denemeleri ayrı test veritabanında yapılır. Canlı kullanıcıyı, gerçek parolayı veya işletme yedeğini içeren arşiv yayımlanmaz. GitHub tesliminde sürüm etiketiyle temiz SQL, kilitli bağımlılıklar, yer tutuculu ortam örneği ve baştan sona kurulum kılavuzu aynı sürüme aittir. Panelde ürün eklemek gibi günlük kayıt işlemleri kurulum SQL'ini değiştirmez.

## cPanel kurulumu ve işletim

1. **Hesabı doğrula.** Web Eko alan adı için Linux ve Python/Nodejs Hosting seçimini, Setup Node.js App menüsünü, sunulan Node.js sürümlerini, RAM/işlem/bağlantı sınırlarını, disk/inode kotasını, HTTPS ve varsa cron/Redis erişimini kaydet. Sağlayıcı panel türünü ayrıca seçtiriyor. [Türk Ticaret rehberi](https://support-center.turkticaret.net/hosting-hizmetinde-node-js-python-uygulamalari-barindirilabilir-mi/)
2. **Tek uygulama kur.** Önerilen mimari Express, sunucuda üretilen HTML ve MySQL bağlantı havuzudur. Bağımlılıkları hesabın desteklediği bakımlı Node.js sürümüne sabitle. Uygulama kökünü ve URL'yi panelde seç, Production modunu ve `app.js` başlangıç dosyasını tanımla. Dinlemeyi Passenger ile uyumlu tut. Dağıtımda gerekiyorsa derlenmiş ön yüz varlıklarını pakete dahil et. [cPanel Node.js rehberi](https://docs.cpanel.net/knowledge-base/web-services/how-to-install-a-node.js-application/)
3. **MySQL'i bağla.** Panelde DB_NAME, DB_USER, DB_HOST, DB_PORT ve TLS bilgilerini ayrı doğrula. Geliştirme makinesinin gerekliyse yalnızca belirli çıkış IP'sine uzak erişim tanımla. TLS doğrulaması ve sınırlı bağlantı havuzu kullan. Dağıtım ve çalışma hesabının yetkileri görevle sınırlı olsun.
4. **Başlat ve yeniden başlat.** Temiz kurulum veya sürüm geçişini uygun veritabanında uygula. Ortam ayarlarından bağlantı, oturum sırrı, mağaza URL'si, ödeme ve e-posta bilgilerini gir. Panelde bağımlılıkları kur, uygulamayı başlat, HTTPS üzerinden vitrin ve paneli aç. Yeniden başlatınca oturumların, yüklenen ürün görsellerinin ve siparişlerin korunduğunu doğrula. Medya dizini sürüm paketinden bağımsız kalmalı.
5. **Apache ve .htaccess.** cPanel'in oluşturduğu Passenger bloğunu koru. Tek HTTPS/alan adı yönlendirmesi tanımla; doğrulanmış proxy başlıklarını dikkate al. Statik dosyalar ve Node rotaları çakışmamalı. `.env`, SQL, log, yedek ve özel medya web kökü dışında olmalı. Ana sayfa, derin ürün bağlantısı, ödeme bildirimi ve 404 davranışı gerçek alan adında sınanır.
6. **İzleme ve bakım.** Sır içermeyen hata/işlem kayıtları, ödeme uyuşmazlık listesi, başarısız bildirimleri yeniden gönderme, medya kotası takibi ve son çalışan sürüme dönüş adımları teslim edilir. Uzun ömürlü ayrı bir işçi zorunluluğu yoktur. Zamanlanmış iş gerekiyorsa hesapta doğrulanan mekanizma ve kesinti sonrası telafi yolu belgelenir.

## SEO, AEO ve önbellek

Ürün yönetiminde SEO başlığı, açıklaması ve sosyal paylaşım görseli ayrı kaydedilir. Alanlar boşken mevcut ürün adı, açıklaması ve görseli kullanılır. Açık ürün sayfasındaki başlık ve ürün verileri katalog kaydından gelir. Paylaşım görseli atanmış bir dosya, ürün bağlantısı kaldırılana kadar medya kütüphanesinden silinemez.

Yönetim → Mağaza sayfaları bölümünde teslimat, iade/değişim ve iletişim başlığı, özeti ve metni düzenlenir. İletişim e-postası ve telefonu isteğe bağlıdır. Kaydetme değişikliği mevcut adreste yayımlar ve eski form daha yeni kaydın üzerine yazamaz. Sipariş takibi kendi bağlantısında kalır. İletişim sayfasına alt menü ve sitemap üzerinden ulaşılır.

- **Arama motorları.** Ürün, marka ve kategori sayfaları sunucudan anlamlı HTML döndürür. Her birinde benzersiz başlık, açıklama, H1, doğru canonical ve paylaşım görseli bulunur. Sitemap yalnızca yayındaki indekslenebilir URL'leri içerir. İç arama ve gelişigüzel filtre birleşimleri indeks dışında tutulur. Kalıcı adres değişiklikleri 301, bulunmayan içerik doğru 404 verir.
- **Ürün verisi.** Gerçek modele göre Product/ProductGroup, varyant SKU'ları, Offer, fiyat, stok ve BreadcrumbList üretilir. Yapılandırılmış veri ile seçili varyantta görünen fiyat ve stok aynı kaydı kullanır. Geçici tükenmede ürün sayfası korunup durum güncellenir. [Google ürün varyantları](https://developers.google.com/search/docs/appearance/structured-data/product-variants)
- **Yanıt motorları.** “Numaramı nasıl ölçerim?”, “Bu modelin kalıbı nasıl?”, “Kargo bedeli nasıl hesaplanır?” gibi sorulara ürün veya yardım sayfasında kısa, görünür ve doğrulanmış cevaplar verilir. Ölçü ve kalıp bilgisi marka/model bazında girilir. Mağaza iletişimi ve güncel politikalar hem vitrinde hem yanıtlarda aynı panel kaydından gelir. [Google'ın yapay zekâ özellikleri rehberi](https://developers.google.com/search/docs/appearance/ai-features)
- **Cache.** Ana sayfadaki yeni ürünler, marka ve kategori listeleri ve filtresiz kataloğun ilk sayfasındaki ürün verisi 30 saniyeye kadar saklanır. `REDIS_URL` ayarlıysa uygulama süreçleri bu veriyi Redis üzerinden paylaşır. Redis yoksa veya bağlantı kesilirse Node.js belleği ve MySQL kullanılır. Ürün, fiyat, yayın durumu, marka ve kategori kaydı ilgili MySQL işlemiyle ortak sürümü değiştirir. Her süreç sonraki istekte yeni sürümü okur. Stok, rezervasyon, kampanya, filtre sonuçları ve ürün detayındaki yapılandırılmış veri güncel MySQL kayıtlarından hesaplanır. Ödeme anındaki stok ve fiyat MySQL'den doğrulanır.
- **Önbellek durumu.** Mağaza sahibi panelden Redis bağlantısını, kullanılan önbelleği, son temizleme zamanını ve işlemi yapan yöneticiyi görür. Temizleme işlemi ortak katalog sürümünü değiştirir ve aynı veritabanı işlemi içinde yönetim geçmişine kaydedilir. Bu sürüm değişikliği yerel ve Redis katalog kayıtlarını sonraki isteklerde geçersiz kılar. Eski Redis kayıtları kendi sürelerinde sona erer.
- **Önbellek istatistikleri.** Panel, yerel bellek ve Redis için katalog veri okumalarının hit/miss sayılarını ve hit oranını gösterir. Bir sayfa birden fazla okuma yapabilir. Redis’e ulaşılamayan okumalar Redis miss sayılmaz. Her süreç birikimli sayaçlarını beş saniyede bir ve normal kapanışta MySQL’e yazar. Panel tüm süreçlerin kayıtlarını toplar. Aynı kayıt tekrar yazıldığında toplam çift sayılmaz.
- **Önbellek grafikleri.** Yerel bellek ve Redis için ayrı hit/miss grafikleri son 24 saati saatlik, son 7 günü günlük aralıklarla gösterir. Saatler İstanbul saatine göre gösterilir. Zaman serisi yeni kaydedilen okumalarla başlar.
- **Kişisel sayfalar.** Hesap, sepet, ödeme ve yönetim yanıtları `private, no-store` kullanır. Kişiselleştirilmiş HTML ortak cache'e girmez. İki farklı müşteriyle oturum, adres ve sepet ayrımı test edilir. Çerezle oturum, CSRF koruması, güvenli parola özeti, hız sınırı ve yönetici işlemlerinde yetki kontrolü uygulanır.

## Geliştirme sırası ve çıkış ölçütleri

| Aşama | Tamamlandığını gösteren deneme |
| --- | --- |
| 1. Barındırma ve temiz kurulum | Ayrı test veritabanına temiz içe aktarma, cPanel'den başlangıç ve yeniden başlatma, HTTPS ile örnek sayfanın açılması. |
| 2. Katalog ve katalog yönetimi | Yönetici kod açmadan marka, ürün, fotoğraf ve numara oluşturur; müşteri mobilde yalnızca stoktaki numarayı bulur. |
| 3. Sepet, ödeme ve sipariş | Son çifti eşzamanlı isteyen iki kişiden yalnızca biri alabilir. Tekrarlanan ödeme bildirimi ikinci sipariş oluşturmaz. Başarısız veya geciken ödeme uzlaştırılabilir. |
| 4. Hesap ve satış sonrası | Girişten sonra sepet ve favori aktarımı, sipariş takibi, kargo, kısmi iade ve numara değişimi test edilir. Başka müşterinin kaydı açılmaz. |
| 5. Panel, içerik ve görünürlük | Yönetici vitrin, kampanya, kargo eşiği, yardım metni ve SEO adresini yayımlar. Mobil vitrin, sitemap, eski URL, sosyal kart ve cache sonucu doğrulanır. |
| 6. Teslim provası | Temiz GitHub paketi yeni bir cPanel kurulumuna alınır; geçişler mevcut veriyi korur. Redis kapalıyken alışveriş tamamlanır. Yönetici yalnızca panelle ürün girişinden iadeye kadar bir siparişi yönetir. |

## Uygulamayı etkileyen açık kararlar

Ödeme adımından önce sağlayıcı ve kabul edilen yöntemler seçilecek. Kargo firması, ücret/eşik, takip entegrasyonu veya elle takip kodu tercihi ve iade/değişim işleyişi satış öncesi netleşecek. Fatura süreci, satıcı bilgileri, mağazanın onayladığı politika metinleri ve işlem e-postası sağlayıcısı yayına hazırlıkta kesinleşecek. Teknik tarafta ilk kontrol gerçek panel özellikleri ile ayrı DB adı, kullanıcı ve bağlantı uç noktasıdır. Çanta ve çorabın satışa açılması ileride verilecek işletme kararıdır.
