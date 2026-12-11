# Kaya Sneakers

![Kaya Sneakers](public/twitter-image.jpg)

Kaya Sneakers, çok markalı bir ayakkabı mağazası için Node.js, Express ve MySQL uygulamasıdır. Vitrin, müşteri hesabı ve yönetim paneli tek uygulamada çalışır. Yerelde kurulabilir ve cPanel’de **Setup Node.js App** üzerinden çalıştırılabilir.

[Yerel kurulum](#yerelde-kurulum) · [cPanel kurulumu](#cpanel-kurulumu) · [Temiz SQL](database/schema.sql) · [Veritabanı kılavuzu](database/README.md) · [Testler](#testler)

## Özellikler

- **Mağaza** — Marka, renk ve numara filtreleri, fotoğraf galerisi, favoriler, stoğa gelince bildirim ve fotoğraflı değerlendirmeler.
- **Sipariş** — Sepet, süreli stok rezervasyonu, kuponlar, otomatik kampanyalar, kayıtlı adresler, kargo takibi, iade ve numara değişimi.
- **Yönetim** — Ürün, stok, medya ve vitrin düzenleme, müşteri notları, yorum onayı, yönetici rolleri, işlem geçmişi ve Excel satış raporları.
- **Altyapı** — İsteğe bağlı Redis ve Google ile giriş, SMTP bildirim kuyruğu, SEO alanları, önbellek grafikleri ve cPanel başlangıç dosyası.

## Yerelde kurulum

1. [ZIP olarak indirin](https://github.com/fvrhatb/kayasneakers/archive/refs/heads/main.zip) ve açın veya depoyu Git ile klonlayın. Terminali `package.json` dosyasının bulunduğu dizinde açın.

   ```sh
   git clone https://github.com/fvrhatb/kayasneakers.git
   cd kayasneakers
   ```
2. Node.js **22.13+ (22 serisi)** veya **24.x** kurun. Boş bir yerel MySQL ya da MariaDB veritabanı oluşturun ve [temiz SQL dosyasını](database/schema.sql) bu veritabanına içe aktarın. Örnek ürün ve müşteri verileri kurulum paketine dahil değildir.
3. [`.env.example`](.env.example) dosyasını aynı dizinde `.env` adıyla kopyalayın. `DB_HOST=127.0.0.1`, `DB_TLS=off` ve kendi `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` değerlerinizi girin. Uygulama varsayılan olarak `http://localhost:3000` adresini kullanır.
4. Bağımlılıkları kurun, ilk mağaza sahibi hesabını oluşturun ve uygulamayı başlatın. `owner:create` komutunu etkileşimli terminalde çalıştırın.

   ```sh
   npm ci
   npm run owner:create
   npm start
   ```

5. [Mağazayı](http://localhost:3000/) veya [yönetim panelini](http://localhost:3000/yonetim) açın. İlk ürünü yayımlamak için panelden marka ekleyin, ürünü taslak oluşturun, görsel ile renk ve numara varyantı girin, ardından ürünü yayımlayın. [Hazırlık denetimi](http://localhost:3000/readyz) veritabanı bağlantısını ve şema sürümünü doğrular.

Tam sipariş akışını denemek için [yerel test ödemesini](#ödeme-ve-siparişi-yerelde-deneme) açın. Bu sürüm gerçek ödeme tahsilatı için bir sağlayıcı entegrasyonu gerektirir. İl, ilçe, mahalle ve sokak seçimi için [adres verisini ayrıca yükleyin](database/README.md#türkiye-adres-referansını-yükleme).

## Sepet ve stok

Ürün sayfasından renk ve numara seçip sepete ekleyin veya ürünü favorilerinize alın. `/sepet` üzerinden adetleri düzenleyebilir ve ürün kaldırabilirsiniz. Yeni ödeme ve stok rezervasyonu için hesabınıza giriş yapın. Rezervasyon anında tüm satırların güncel fiyatı, yayın durumu ve stoğu MySQL'den kontrol edilir. Tüm çiftler birlikte 15 dakika ayrılır. Bir satır yetersizse hiçbir satır ayrılmaz. Tekrar gönderim mevcut rezervasyonun bitişini korur. İptal veya sürenin dolmasıyla stok yeniden kullanılabilir, sepet içeriği kalır. Zamanlanmış görev veya Redis kurulumu gerekmez.

Giriş veya kayıt sırasında aynı tarayıcıdaki misafir sepeti ve favoriler hesaba aktarılır. İki sepetteki aynı SKU'nun adetleri toplanır ve varsa eski rezervasyonlar kaldırılır. Ödeme amacıyla başlayan giriş tamamlandığında stok uygunsa birleşen sepet rezerve edilir ve ödeme ekranı açılır. Stok yetersizse güncel sepet görünür. Yönetimde her renk ve numaranın fiziksel, ayrılmış ve satılabilir miktarları görünür.

## Kupon ve kampanyalar

**Yönetim → Kupon ve kampanyalar** ekranında sabit TL veya yüzde indirimi, minimum tutar ve İstanbul saatiyle geçerlilik aralığı belirlenir. Kod duraklatılabilir. Müşteri sepette bir kod uygular.

**Yeni kampanya** ile kod girişi gerektirmeyen otomatik indirim oluşturabilirsiniz. Aynı kapsam, minimum tutar, tarih ve kullanım limitleri geçerlidir. Sepet, en yüksek indirimi sağlayan uygun kampanyayı otomatik seçer. Eşitlikte önce oluşturulan kampanya kullanılır. Müşterinin girdiği geçerli bir kupon, otomatik kampanyanın yerini alır. Sepette tek indirim uygulanır.

**X al Y öde** kuralında uygun ürünlerin sepet adedi sayılır. Her tamamlanan X'li grup için X − Y adet ücretsiz olur. Ücretsiz adetler uygun ürünler arasından birim fiyatı en düşük olanlardan seçilir. Altı uygun çiftte “3 al 2 öde” en ucuz iki çifti, dört uygun çiftte en ucuz bir çifti ücretsiz yapar. Kullanım limiti sipariş başına bir kez sayılır.

Kuponu marka, kategori ve tek tek ürünlerle sınırlayabilirsiniz. Ürün seçimi modelin yayındaki tüm renk ve numaralarını kapsar. Boş bırakılan grup tüm seçenekleri kapsar. Ürün seçim yapılan her gruptan bir seçeneğe uymalıdır. Kuponun minimumu ve indirimi uygun ürünlerin ara toplamından hesaplanır. Sabit indirim uygun ara toplamı aşarsa o tutarla sınırlanır. Kupon ürün ara toplamının tamamını karşılıyorsa uygulanmaz. Ücretsiz kargo eşiği sepetin tüm ürünlerinin indirim öncesi ara toplamını kullanır.

Toplam kullanım ve hesap başına kullanım sınırları isteğe bağlıdır. Panel ödemesi onaylanan siparişleri kullanım sayısına ekler. Ödeme başlatıldığında kullanım hakkı stok rezervasyonunun bitimine kadar ayrılır. Reddedilen, iptal edilen veya süresi dolan ödeme hakkı serbest bırakır. Süresi dolduktan sonra gelen başarılı bildirimde hak kalmamışsa ödeme incelemeye düşer. İade, kullanılmış kupon hakkını geri açmaz.

Kupon ödeme başlangıcında yeniden doğrulanır. Başlatılmış ödemede kupon kodu ve her ürün satırının indirim tutarı saklanır. Sipariş bu dağılımı alır ve ücret iadesinde ilgili ürünün indirimli tutarı dikkate alınır.

## Ödeme ve siparişi yerelde deneme

Canlı cPanel için `PAYMENT_MODE=disabled` bırakın. Sağlayıcı seçildiğinde onun barındırılan ödeme ekranı ve sunucu bildirimi doğrulaması bağlanacaktır. Aşağıdaki işlemler yerel test veritabanı ve loopback mağaza adresi içindir. Test akışı gerçek para çekmez.

1. Güncel temiz SQL'i veya mevcut kurulum için gerekli geçişleri uygulayın. Yerel `.env` içinde `PAYMENT_MODE=local-test` seçin. `PAYMENT_TEST_SECRET` için örneğin `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` ile üretilen değeri yalnızca bu dosyaya yazın. Uygulamayı yeniden başlatın.
2. Ürünü sepete ekleyin ve hesabınızla ödemeye ilerleyin. Ödeme formunda teslimat bilgilerini ve kargo dâhil toplamı kontrol edin. Ödemeyi başlatınca gösterilen 32 karakterlik referansı alın. Bu aşamada fiziksel stok ve sipariş sayısı değişmez.
3. Mağaza sahibi hesabıyla **Yönetim → Ödeme incelemeleri → Onay bekliyor** bölümünde ödeme referansını açın. Tutarı kontrol edip **Test ödemesini onayla** veya **Test ödemesini reddet** işlemini tamamlayın. Ret, ilgili stok rezervasyonunu kaldırır ve ürünleri sepette bırakır. Ret formuna neden yazarsanız müşteri ödeme durumunu yenilediğinde sonuçla birlikte bu metni görür.
4. Müşteri siparişini hesabında, mağaza sahibi yönetim panelinde izler. Tutar veya para birimi uyuşmazlığı ve karşılanamayan geç onay manuel incelemeye gider. İnceleme kuyruğu gerçek para iadesi başlatmaz.

Sağlayıcı bildirimi akışını test etmek için yerel terminalden `npm run payment:test -- REFERANS success 12550` çalıştırabilirsiniz. Son değer kuruştur ve ekrandaki kargo dâhil toplamı karşılamalıdır. Aynı bildirimi yeniden ilettiğinizde tek sipariş kalır. Başarısız ödeme denemesinde yeni bir rezervasyon için `failed` kullanabilirsiniz.

Teslimat adresi, fatura adresi, e-posta, ürün adı, renk, numara, adet ve fiyat ödeme başlangıcında kaydedilir. Ödeme sonucu tarayıcı dönüşünden bağımsız olarak sunucuda işlenir. Stok düşümü, sipariş satırları ve rezervasyonun satışa çevrilmesi aynı MySQL işlemi içinde tamamlanır.

## Kargo ve sipariş takibi

**Yönetim → Kargo ve teslimat** ekranında standart kargo ücretini ve varsa ücretsiz kargo limitini TL cinsinden kaydedin. İlk kayda kadar kargo ücretsizdir. Ürünlerin ara toplamı limite ulaştığında kargo bedeli düşer. Sepet, limite kalan tutarı gösterir. Ödeme başladığında kargo bedeli ödeme kaydına alınır ve onaylandığında siparişe aktarılır.

**Yönetim → Siparişler → Sipariş ayrıntısı** ekranında ödenmiş siparişi hazırlanmaya alın veya firma ve takip kodunu girip **Kargoya verildi** durumunu kaydedin. Kargo ulaştığında **Teslim edildi** durumunu seçin. Firma ve kod gerekirse aynı ekrandan düzeltilebilir. Kargoya veriliş ve teslim tarihleri ilk durum geçişinde kaydedilir.

Üyeler **Hesabım → Siparişlerim** ekranında kendi durumunu ve takip bilgilerini görür. Eski misafir siparişlerinin durum bağlantısı, siparişi başlatan tarayıcıda açılabilir. Paneldeki kargo işlemleri manuel yürütülür. Taşıyıcı sorgusu ayrı bir entegrasyon aşamasıdır.

## İade ve numara değişimi

Ödenmiş ve teslim edilmiş siparişin ayrıntısını açın. Ürün satırından adet, gerekçe ve talep türünü seçin. Değişimde aynı model ve renk için yeni numara seçilir. Açık veya tamamlanmış talepler kalan adedi azaltır. Reddedilen bir talebin adedi yeniden kullanılabilir. Üye ve misafir talebin durumunu sipariş ekranından izler.

**Yönetim → İade ve değişim** ekranında talebi onaylayın veya gerekçesiyle reddedin. Teslim alınan ürünü işaretleyin. Yeniden satılabilir ürünü stoğa almak ayrı bir işlemdir.

- Ücret iadesi, sağlayıcının panelinde gerçekleştirilip tamamlandıktan sonra gerçek iade tutarı Kaya Sneakers yönetiminde kaydedilir. Bu kayıt tek başına para transferi başlatmaz.
- Yeni numara sevk edilirken firma ve takip kodu girilir. Satılabilir stok aynı işlemde kontrol edilip düşülür. Başka müşteriye ayrılmış çiftler kullanılamaz. İlk talep yeni numarayı ayırmaz.

Her yönetim işlemi talep geçmişinde işlemi yapan kişi ve zamanla görünür. Mağazanın kesin başvuru süresi ve iade politikası yayıma hazırlık aşamasında tanımlanacaktır.

## Sipariş e-postaları

Ödeme onayında sipariş özeti gönderilir. Kargoya verildiğinde veya takip bilgisi düzeltildiğinde taşıyıcı, kod ve mağazadaki takip bağlantısı bildirilir. İade ve değişim için karar ve işlemin tamamlanma bildirimi gönderilir. Üye bağlantıları girişten sonra doğrudan ilgili sipariş bölümünü açar. Kuyruk kaydı ilgili mağaza işlemiyle birlikte oluşturulur. SMTP gönderim hataları sipariş akışından bağımsız olarak yeniden denenir. **Yönetim → Sipariş e-postaları** ekranında durumu görebilir ve gönderimi başarısız olan bir bildirimi yeniden kuyruğa alabilirsiniz.

Sipariş, kargo, iade ve test ödeme reddi mesajları aynı HTML e-posta bileşenlerini kullanır. Marka başlığı, mesaj girişi, ayrıntı tablosu ve bağlantı düğmesi `src/order-mail-components.js` dosyasındadır. Her mesaj düz metin sürümüyle birlikte hazırlanır. Test ödemesi panelden reddedildiğinde müşteriye ödeme durumu bağlantısı ve yazılmışsa ret nedeni bildirilir. Aynı ret işleminin tekrarı ikinci bir e-posta kaydı oluşturmaz.

Fotoğraflı ürün yorumu reddedilince aynı bileşenlerle ret nedeni ve **Yorumumu düzenle** bağlantısı gönderilir. Bağlantı girişten sonra yorum sahibini ürün sayfasındaki düzenleme formuna götürür. E-posta Yönetim → Sipariş e-postaları bölümünden önizlenebilir.

Yerelde `MAIL_MODE=preview` ile uygulama kuyruğu otomatik işler. Panelde mesajların konu, içerik ve bağlantıları görünür. Bu mod yerel mağaza ve yerel veritabanında çalışır. Mesajlar yalnızca panelde önizlenir.

Tek bir gerçek posta kutusuyla yerel test için `MAIL_MODE=local-smtp`, `MAIL_LOCAL_TO` ve SMTP değerlerini özel ortamda ayarlayın. Ödeme veya siparişteki adres test adresiyle eşleşirse e-posta `[Yerel test]` konusuyla otomatik gönderilir. Diğer yerel bildirimler panelde önizlenir. Yerel uygulama yalnızca loopback üzerinde dinler.

Canlı gönderim için özel ortam ayarlarında `MAIL_MODE=smtp`, doğrulanmış gönderen adresi için `MAIL_FROM` ve sağlayıcının verdiği `MAIL_SMTP_HOST`, `MAIL_SMTP_PORT`, `MAIL_SMTP_USER`, `MAIL_SMTP_PASS` değerlerini kullanın. 465 portunda doğrudan TLS, diğer portlarda zorunlu STARTTLS kullanılır. Parolayı özel ortam dosyasına girin. [Nodemailer SMTP](https://nodemailer.com/smtp)

cPanel **Cron Jobs** açıksa, hesapta izin verilen bir aralıkta (örneğin her 5 dakika) aynı Node.js sürümüyle `scripts/process-order-mail.js` çalıştırın. Passenger ortamındaki değişkenler Cron'a otomatik aktarılmayabilir. Cron için uygulamanın DB, site, üretim, medya ve e-posta ayarlarını web kökü dışındaki erişimi sınırlı bir ortam dosyasından okuyabilirsiniz. Aşağıdaki yer tutucuları cPanel'in verdiği mutlak yollarla değiştirin. [cPanel Cron Jobs](https://docs.cpanel.net/cpanel/advanced/cron-jobs/)

```sh
/MUTLAK/NODE --env-file=/MUTLAK/OZEL/kaya-mail.env /MUTLAK/UYGULAMA/scripts/process-order-mail.js
```

Aynı görev stok bildirimlerini de işler. Ürün detayında müşterinin istediği renk ve numara satılabilir stok kazanınca hesap adresine bir e-posta gönderilir. **Yönetim → Stok bildirimleri** bekleyen ve işlenen istekleri gösterir. Yerel önizlemede test adresi haricindeki alıcılara gönderim yapılmaz.

Parolayla kayıt olanlara aynı görev e-posta doğrulama bağlantısı gönderir. Bağlantı 24 saat geçerlidir ve ilgili hesapta bir kez onaylanabilir. Önceden parolayla kayıt olanlar profilden bağlantı isteyebilir. Google tarafından doğrulanmış bağlı hesaplar stok bildirimine doğrudan erişir. Yerel önizlemede doğrulama bağlantısı yalnız ilgili hesabın **Profil ve giriş** sayfasında gösterilir.

Giriş ekranındaki **Şifremi unuttum** işlemi parolalı hesabın adresine 30 dakika geçerli, tek kullanımlık bir bağlantı gönderir. Yeni parola kaydedildiğinde mevcut oturumlar kapanır. Sıfırlama e-postası aynı Cron göreviyle gönderilir. Yerel SMTP testinde gönderim `MAIL_LOCAL_TO` adresiyle sınırlıdır.

**Profil ve giriş → İki adımlı doğrulama** doğrulanmış e-posta adresi olan hesaplarda açılabilir. Açma, kapatma ve sonrasındaki giriş kodları mevcut Cron göreviyle gönderilir. Altı basamaklı kod 10 dakika geçerlidir. Yerel önizlemede kod, yalnız işlemi başlatan tarayıcının kod ekranında gösterilir.

**Hesabım → E-posta değiştir** formu mevcut şifreyi doğrular ve yeni adrese bir saat geçerli bağlantı gönderir. Aynı hesapta açıkça onaylanınca yeni adresle giriş yapılabilir. Diğer oturumlar ve önceki adrese gönderilen güvenlik bağlantıları iptal edilir. Bu e-postalar mevcut Cron göreviyle işlenir.

Yeni tarayıcıdan başarılı parola veya Google girişinde doğrulanmış hesap adresine tarayıcı ve İstanbul saatiyle giriş zamanı gönderilir. Aynı tarayıcı, 180 gün geçerli çerezle tanınır. Bildirimi mevcut Cron görevi işler. Yerelde yalnız `MAIL_LOCAL_TO` adresi gerçek SMTP alıcısı olabilir.

Yeni cihaz e-postasındaki **Bu giriş bana ait değil** düğmesi oturumu kapatmadan önce açık onay ister. Bağlantı yedi gün geçerlidir. Onaylanan girişin oturumu kapatılır ve müşteri şifre sıfırlamaya yönlendirilir.

İki Cron çalışması çakışırsa MySQL aynı anda tek çalışanın göndermesini sağlar. Geçici hatalar 1, 5, 20 ve 60 dakika sonra yeniden denenebilir. `Gönderildi`, SMTP sunucusunun mesajı kabul ettiğini gösterir. SMTP sunucusunun kabulü kaydedilmeden süreç kesilirse sonraki deneme aynı Message-ID değerini kullanır.

## Ürün SEO’su ve mağaza sayfaları

**Yönetim → Ürünler → Ürün ayrıntısı → SEO ve paylaşım** bölümünde SEO başlığı, açıklaması ve paylaşım fotoğrafı ayrı kaydedilir. Alanlar boşsa ürünün mevcut adı, açıklaması ve fotoğrafı kullanılır. Paylaşım için yüklenen görsel, üründeki bağlantısı kaldırılana kadar medya kütüphanesinde korunur. [Google başlık ve açıklama kılavuzları](https://developers.google.com/search/docs/appearance/title-link) · [Open Graph](https://ogp.me/)

**Yönetim → Mağaza sayfaları** bölümünden teslimat, iade ve iletişim metinleri düzenlenebilir. İletişim sayfasına tıklanabilir e-posta adresi ve telefon eklenebilir. Kaydettiğiniz içerik hemen yayımlanır. Boş satırlarla metni paragraflara ayırabilirsiniz.

## Google ile giriş

Google Auth Platform → Clients bölümünde uygulama tipi **Web application** olmalıdır. Aşağıdaki yerel adresler `PORT=3217` örneği içindir. Varsayılan yerel kurulumda `3000` kullanın. Canlıda `SITE_URL` için kendi mağazanızın HTTPS adresini girin.

| Authorized JavaScript origins | Authorized redirect URIs |
| --- | --- |
| `http://localhost:3217` | `http://localhost:3217/hesabim/google/callback` |
| `http://127.0.0.1:3217` | `http://127.0.0.1:3217/hesabim/google/callback` |
| `https://sneakers.example.com` | `https://sneakers.example.com/hesabim/google/callback` |

Google dönüş adresi şema, alan adı, port ve yol dâhil tam eşleşmelidir. İşlem sunucuda gerçekleştiğinden JavaScript origin listesi tarayıcı SDK'sı için gerekli olur. Mağaza müşterilerinin kendi Google hesabını kullanabilmesi için Audience türünü **External** seçin. İstenen kapsamlar `openid`, `email` ve `profile` ile sınırlıdır. [Google web sunucusu kılavuzu](https://developers.google.com/identity/protocols/oauth2/web-server) · [Google uygulama hedef kitlesi](https://support.google.com/cloud/answer/15549945)

`GOOGLE_CLIENT_ID` ve `GOOGLE_CLIENT_SECRET` değerlerini geliştirmede özel `.env` dosyasından, canlıda **Setup Node.js App → Environment variables** bölümünden sağlayın ve uygulamayı yeniden başlatın. Mevcut kurulumlarda [veritabanı geçişlerini](database/README.md) sırayla uygulayın. Yeni kurulum için temiz şemayı kullanın. Mevcut müşteri, parolayla giriş yaptıktan sonra **Hesabım → Profil ve giriş** bölümünden Google hesabını bağlayabilir. Yönetim paneline mevcut parola girişiyle erişilir.

## cPanel kurulumu

1. Turkticaret.Net Web Eko hesabında alan adının Linux **Python/Nodejs Hosting** altyapısında olduğunu ve **Setup Node.js App** seçeneğini doğrulayın. Bu sürümün destek aralığı Node.js 22.13+ (22 serisi) veya 24.x'tir. Yerel doğrulama 24.x ile yapılmıştır. [Sağlayıcının rehberi](https://support-center.turkticaret.net/hosting-hizmetinde-node-js-python-uygulamalari-barindirilabilir-mi/)
2. Kaynakları hesap ana dizininde örneğin `apps/kayasneakers` altına koyun. Alan adının web kökünü uygulama kaynaklarından ayrı tutun. `public/` içeriğini Express sunabilir. Apache'den de sunacaksanız yalnızca bu dizinin içeriğini web köküne yerleştirin. Panelin oluşturduğu `.htaccess` dosyasındaki Passenger satırlarını koruyup gerekiyorsa [statik dosya kurallarını](public/.htaccess) birleştirin.
3. cPanel'de boş MySQL veritabanını ve yetkili kullanıcıyı hazırlayın. phpMyAdmin'de **doğru boş veritabanını seçerek** [database/schema.sql](database/schema.sql) dosyasını bir kez içe aktarın. Geçmiş bir kurulumu güncellemek için [geçiş kılavuzunu](database/README.md) izleyin.
4. **Setup Node.js App → Create Application** ekranında uygulama kökünü `apps/kayasneakers`, URL'yi mağaza alan adının kökü, modu **Production**, başlangıç dosyasını **app.js** seçin. Bağımlılıklar saf JavaScript'tir. Ayrı bir derleme adımı yoktur. Panelde **Run NPM Install** kullanabilir veya panelin gösterdiği sanal ortamı etkinleştirip uygulama kökünde `npm ci --omit=dev` çalıştırabilirsiniz. [cPanel başlangıç dosyası](https://docs.cpanel.net/knowledge-base/web-services/how-to-install-a-node.js-application/)
5. Ortam değişkenlerini aşağıdaki tabloya göre girin. cPanel alan adı ayarlarında geçerli SSL sertifikasıyla **Force HTTPS Redirect** etkinleştirin. Aynı yönlendirmeyi iki katmanda tanımlamak döngüye neden olabilir. Uygulamayı yeniden başlatın.
6. Panelin gösterdiği Node.js sanal ortamında, uygulama kökünden `npm run owner:create` çalıştırın. Komut adı, e-postayı ve parolayı etkileşimli olarak sorar. İlk sahip hesabı oluşturulduktan sonra `/hesabim` üzerinden giriş yapın. Katalog ve stok değişiklikleri `/yonetim` altında yapılır.
7. `/healthz` süreç çalışırken 200 döner. `/readyz` MySQL bağlantısını ve kurulum sürümünü doğrular; hazır değilken 503 döner. İlk kurulumda, bir taslak model ve stoklu numara ekleyip yayımlayın. Üyelik, derin ürün bağlantısı, görsel yükleme, HTTPS ve panelden yeniden başlatma sonrası kalıcılığı gerçek hesapta sınayın.

### Ortam değerleri

| Değişken | Kullanım |
| --- | --- |
| `NODE_ENV`, `SITE_URL` | Canlıda `production` ve dışarıdan kullanılan HTTPS kök adresi. Çerez ve form kaynağı denetimleri bu ayarlara bağlıdır. |
| `DB_HOST`, `DB_PORT` | Sağlayıcının verdiği MySQL sunucu adı ve port. Uzak erişim için sertifikayla eşleşen DNS adını kullanın. Paylaşılan web IP'si tek başına bu bilgiyi sağlamaz. |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Seçilmiş veritabanının tam cPanel adı ve çalışma kullanıcısının bilgileri. Uygulama kullanıcısı için erişimi bu veritabanıyla sınırlayın. İçe aktarma yetkileri ayrı kullanılabilir. |
| `DB_TLS`, `DB_CA_FILE` | Varsayılan `verify`. Gerekiyorsa güvenilen özel sertifika makamının PEM dosya yolunu girin. `off` yalnızca aynı makinedeki loopback bağlantısında kabul edilir. Uzak geliştirme adresine izin verirken yalnızca gerekli istemci IP'sini yetkilendirin. |
| `DB_POOL_SIZE` | Her Passenger süreci için varsayılan dört bağlantı. Toplamı hosting hesabının kotasına göre ayarlayın. |
| `MEDIA_DIR` | Ürün fotoğrafları için sürüm ve web kökleri dışında, uygulama kullanıcısına yazılabilir özel dizinin mutlak yolu. Yeniden dağıtımlarda aynı yolu kullanın. Geliştirmede varsayılan `uploads/`. Medyayı özel DB yedeğiyle birlikte yedekleyin. |
| `TRUST_LOOPBACK_PROXY` | Varsayılan `0`. Yalnızca bağlantıyı sonlandıran güvenilir yerel proxy istemci IP başlıklarını yeniden yazıyorsa `1` yapın. Giriş denemesi sınırları için iki ayrı bağlantıyla IP ayrımını doğrulayın. |
| `PORT` | Yerel varsayılan 3000. cPanel'de Passenger dinleme işlemini devralır. |

## Önbellek

Katalog önbelleği ana sayfadaki yeni ürünleri, marka ve kategori listelerini ve filtresiz katalog verisini süreç belleğinde 30 saniyeye kadar tutar. Ürün, fiyat, yayın, marka ve kategori güncellemesi ortak MySQL sürümünü değiştirir. Panel üzerinden kaydettiğiniz değişiklik sonraki istekte görünür. Uygulama dışından yapılan doğrudan SQL değişiklikleri önbelleğin süresi dolunca görünür. Stok ve kampanya sonuçları güncel sorgudan gelir, HTML her istekte yeniden hazırlanır.

cPanel hesabında Redis sunuluyorsa **Setup Node.js App → Environment variables** altında `REDIS_URL` değerini girip uygulamayı yeniden başlatın. Aynı hesapta örnek adresler `redis://127.0.0.1:6379/0` ve `unix:///hesap/yolu/redis.sock` biçimindedir. Uzak bağlantıda sağlayıcının `rediss://` adresini kullanın. Kimlik bilgileri içeren adresi yalnızca özel ortam değişkenine girin.

Redis, cPanel’deki uygulama süreçleri arasında katalog verisini paylaşır. Boş `REDIS_URL`, bağlantı hatası veya zaman aşımında uygulama yerel önbellekle ve MySQL ile devam eder. Fiyat değiştiğinde MySQL sürümü yenilenir. Numara stoğu, stok filtreleri ve kampanya uygunluğu canlı sorgulanır. [Redis bağlantı adresleri](https://redis.io/docs/latest/develop/clients/connection-urls/)

**Yönetim → Önbellek durumu** ekranı Redis bağlantısını ve kullanılan önbelleği gösterir. **Katalog önbelleğini temizle** ortak katalog sürümünü yeniler. Tüm süreçler sonraki katalog isteğinde güncel MySQL verisini yükler. Eski Redis kayıtları kendi süreleri dolunca silinir.

Panel, son temizlemenin zamanını İstanbul saatiyle ve işlemi yapan yöneticinin o anda kayıtlı adıyla gösterir. **İşlem geçmişi → Önbellek temizleme** filtresinden önceki temizlemelere ulaşılabilir.

**Önbellek istatistikleri** yerel bellek ve Redis için hit, miss ve hit oranını ayrı ayrı gösterir. Sayaçlar katalog veri okumalarını ölçer. Başarısız veya atlanan Redis okumaları Redis miss sayılmaz. Panel tüm uygulama süreçlerinin MySQL’e kaydedilen toplamını gösterir. Her süreç yeni okumaları yaklaşık beş saniyede bir ve Passenger kapanışı dahil normal kapanışta toplu kaydeder. Kataloğu temizlemek veya uygulamayı yeniden başlatmak kaydedilen toplamları korur. Süreç zorla durdurulursa bellekteki son grup kaybolabilir.

Grafiklerde **Son 24 saat** saatlik, **Son 7 gün** günlük hit ve miss sayılarını gösterir. Yerel bellek ve Redis ayrı grafiklere sahiptir. Zaman serisi bu özelliğin kurulmasından sonraki okumalarla oluşur.

## Yönetici yetkileri

Mağaza sahibi **Yönetim → Yöneticiler** ekranında doğrulanmış e-postası olan müşteri hesabına yönetici yetkisi verebilir. Yetki kaldırılınca hesap müşteri rolüne döner. İki işlem de ilgili hesabın açık oturumlarını kapatır ve işlem geçmişine kaydedilir. Sahip hesabının ve işlemi yapan kişinin kendi rolünün değişmesi panelden engellenir.

## Testler

```sh
npm test
```

MySQL/MariaDB entegrasyon testlerini çalıştırmak için [yerel test veritabanı ayarlarını](database/README.md#geliştirici-doğrulaması) kullanın. Entegrasyon testleri boş kurulum ve sürüm geçişlerini, stok rezervasyonunu, siparişleri ve yönetim yetkilerini geçici veritabanlarında doğrular.

