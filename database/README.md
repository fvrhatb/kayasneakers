# MySQL kurulumu ve sürüm geçişleri

## Boş veritabanına kurulum

cPanel üzerinden veritabanını oluşturup kullanıcıyı yetkilendirin. phpMyAdmin'de hedef veritabanını seçin ve tablo listesinin boş olduğunu kontrol edin. **İçe aktar** sekmesinden [schema.sql](schema.sql) dosyasını çalıştırın. Dosya tablo ve indeksleri oluşturur, yabancı anahtarları tanımlar ve uygulanan sürümü kaydeder.

Kurulu sürümleri görmek için şu sorguyu çalıştırın.

```sql
SELECT version, applied_at FROM schema_migrations ORDER BY version;
```

Güncel sürüm `049_staff_roles` değeridir. Temiz SQL tüm sürümleri kaydeder. İşletme kayıtları, kuponlar, mağaza sayfası düzenlemeleri, e-posta kuyrukları, stok bildirimleri, vitrin ve kargo ayarları ile adres referans tablosu boş başlar. Adres seçimini etkinleştirmek için adres verisini ayrıca aktarın.

## Mevcut mağazayı yükseltme

`016_seo_shop_pages` kayıtlıysa [017_coupons.sql](migrations/017_coupons.sql) dosyasını içe aktarın. Kupon tablosu boş başlar. Mevcut ödeme ve sipariş tutarları korunur. Yeni ödemelerde kupon ve indirim ayrıca kaydedilir.

`017_coupons` kayıtlıysa eski Node.js uygulamasını durdurun, [018_coupon_usage_limits.sql](migrations/018_coupon_usage_limits.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Var olan kuponlar limitsiz başlar. Önceki sürüm yalnızca kodu sakladığı için geçiş, geçmiş ödemeleri güncel kupon koduyla eşleştirir. Değiştirilmiş veya başka bir kupona verilmiş eski kodların geçmişini kesin olarak eşleştirmek mümkün değildir. Yeni ödemelerde kupon kimliği de kaydedilir.

`018_coupon_usage_limits` kayıtlıysa Node.js uygulaması kapalıyken [019_coupon_catalog_scope.sql](migrations/019_coupon_catalog_scope.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Mevcut kuponlar tüm ürünlere açık kalır. Geçiş öncesinde başlatılan ödemeler eski indirim dağıtımını kullanır. Yeni ödemelerde indirim her ürün satırında ayrıca saklanır.

`019_coupon_catalog_scope` kayıtlıysa Node.js uygulaması kapalıyken [020_coupon_product_scope.sql](migrations/020_coupon_product_scope.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Mevcut kuponların marka ve kategori kuralları korunur. Ürün listeleri panelden seçilene kadar boş başlar.

`020_coupon_product_scope` kayıtlıysa Node.js uygulaması kapalıyken [021_automatic_campaigns.sql](migrations/021_automatic_campaigns.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Mevcut kuponlar kodla kullanılmaya devam eder. Yeni otomatik kampanyalar panelden oluşturulur.

`021_automatic_campaigns` kayıtlıysa Node.js uygulaması kapalıyken [022_quantity_campaigns.sql](migrations/022_quantity_campaigns.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Mevcut kampanya kuralları ve kaydedilmiş sipariş indirimleri korunur.

`022_quantity_campaigns` kayıtlıysa Node.js uygulaması kapalıyken [023_campaign_free_quantities.sql](migrations/023_campaign_free_quantities.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Yeni ödemelerde ücretsiz adetler satır bazında saklanır. Önceki ödeme kayıtları genel indirim etiketini kullanır.

`023_campaign_free_quantities` kayıtlıysa [024_report_indexes.sql](migrations/024_report_indexes.sql) dosyasını içe aktarın. Satış, iade ve stok hareketlerinin tarihe göre sorgulanması için indeks eklenir.

`024_report_indexes` kayıtlıysa [025_stock_alerts.sql](migrations/025_stock_alerts.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Stok bildirimleri boş başlar. Mevcut e-posta görevi bu bildirimleri de işler.

`025_stock_alerts` kayıtlıysa [026_email_verification.sql](migrations/026_email_verification.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Mevcut hesaplar korunur. Parolalı hesaplar profilden doğrulama bağlantısı isteyebilir. Bağlı Google hesapları doğrulanmış kabul edilir.

`026_email_verification` kayıtlıysa [027_password_reset.sql](migrations/027_password_reset.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Parola sıfırlama kuyruğu boş başlar. Mevcut e-posta görevi bu kuyruğu da işler.

`027_password_reset` kayıtlıysa [028_email_change.sql](migrations/028_email_change.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. E-posta değişikliği istekleri için boş kuyruk oluşturulur. Mevcut hesap ve sipariş kayıtları korunur.

`028_email_change` kayıtlıysa [029_session_activity.sql](migrations/029_session_activity.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Eski oturumlar geçerliliğini korur. Cihaz etiketi ve son etkinlik, bir sonraki doğrulanmış istekte kaydedilir.

`029_session_activity` kayıtlıysa [030_login_alerts.sql](migrations/030_login_alerts.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Tanınan tarayıcı ve giriş bildirimi tabloları boş başlar. Mevcut oturumlar geçerlidir ve tarayıcılar ilk başarılı girişte tanınır.

`030_login_alerts` kayıtlıysa [031_unrecognized_login.sql](migrations/031_unrecognized_login.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Yeni bildirimler hedef oturumla ilişkilendirilir. Önceki bildirimler aktif oturumlar bağlantısını kullanır.

`031_unrecognized_login` kayıtlıysa [032_email_otp.sql](migrations/032_email_otp.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. İki adımlı doğrulama mevcut hesaplarda kapalı başlar. Kod kuyruğu boştur ve mevcut e-posta göreviyle işlenir.

`032_email_otp` kayıtlıysa [033_customer_notes.sql](migrations/033_customer_notes.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. İç destek notları tablosu boş başlar. Müşteri geçmişi mevcut hesaba bağlı sipariş ve iade kayıtlarından okunur.

`033_customer_notes` kayıtlıysa [034_customer_note_actions.sql](migrations/034_customer_note_actions.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Mevcut destek notları düzenlenebilir. Geçiş not metinlerini korur.

`034_customer_note_actions` kayıtlıysa [035_payment_rejection_reason.sql](migrations/035_payment_rejection_reason.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Mevcut ödeme kayıtlarında ret nedeni boş başlar. İç inceleme nedenleri ayrı alanda korunur.

`035_payment_rejection_reason` kayıtlıysa [036_test_payment_rejection_mail.sql](migrations/036_test_payment_rejection_mail.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Kuyruk, yeni test ödeme retlerini ödeme kaydıyla ilişkilendirir. Mevcut e-postalar korunur.

`036_test_payment_rejection_mail` kayıtlıysa [037_customer_note_pins.sql](migrations/037_customer_note_pins.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Mevcut destek notları sabitleme yapılana kadar kayıt sırasıyla gösterilir.

`037_customer_note_pins` kayıtlıysa [038_management_activity.sql](migrations/038_management_activity.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Yeni fiyat ve sipariş durumu değişiklikleri işlem geçmişine kaydedilir. Mevcut stok hareketleri kendi kayıtlarından görüntülenir.

`038_management_activity` kayıtlıysa [039_stock_movement_identity.sql](migrations/039_stock_movement_identity.sql) dosyasını içe aktarın ve güncel uygulamayı başlatın. Yeni stok hareketleri işlem anındaki ürün adı, SKU, renk, numara ve işlemi yapan kişinin adını saklar. Mevcut stok kayıtları ve tutarları korunur.

`039_stock_movement_identity` kayıtlıysa [040_product_reviews.sql](migrations/040_product_reviews.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Ürün değerlendirmeleri boş başlar. Mevcut sipariş kalemleri varyantın bağlı olduğu ürünle eşleştirilir. Yeni siparişler ürün kimliğini doğrudan kaydeder.

`040_product_reviews` kayıtlıysa [041_product_review_photos.sql](migrations/041_product_review_photos.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Yorum fotoğrafları yorumlarına bağlı olarak saklanır. Fotoğraflar mevcut yorumlara sonradan eklenebilir.

`041_product_review_photos` kayıtlıysa [042_product_review_moderation.sql](migrations/042_product_review_moderation.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Mevcut fotoğraflı yorumlar onay kuyruğuna alınır. Daha önce gizlenen yorumların gizli durumu korunur.

`042_product_review_moderation` kayıtlıysa [043_product_review_rejection_reason.sql](migrations/043_product_review_rejection_reason.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Önceki yorum kararları korunur ve ret nedeni alanı boş başlar.

`043_product_review_rejection_reason` kayıtlıysa [044_product_review_rejection_mail.sql](migrations/044_product_review_rejection_mail.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Yorum reddi e-postaları sonraki ret kararlarıyla kuyruğa alınır.

`044_product_review_rejection_mail` kayıtlıysa [045_catalog_cache_revision.sql](migrations/045_catalog_cache_revision.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Katalog sürüm tablosu boş başlar ve ilk panel değişikliğiyle oluşturulan tek satırı tutar.

`045_catalog_cache_revision` kayıtlıysa [046_catalog_cache_activity.sql](migrations/046_catalog_cache_activity.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Geçiş, sonraki panel temizlemelerini işlem geçmişinde kaydetmek için işlem türü ekler.

`046_catalog_cache_activity` kayıtlıysa [047_catalog_cache_stats.sql](migrations/047_catalog_cache_stats.sql) dosyasını içe aktarın ve uygulamayı yeniden başlatın. Kalıcı önbellek sayaçları bu geçişten sonraki okumalarla başlar.

`047_catalog_cache_stats` kayıtlıysa [048_catalog_cache_history.sql](migrations/048_catalog_cache_history.sql) ve [049_staff_roles.sql](migrations/049_staff_roles.sql) dosyalarını sırayla içe aktarın, ardından uygulamayı yeniden başlatın. Grafik verileri yeni katalog okumalarıyla oluşur. Mevcut sahip ve müşteri rolleri korunur, atanan yöneticiler ayrı rolle kaydedilir.

`015_order_emails` kayıtlıysa [016_seo_shop_pages.sql](migrations/016_seo_shop_pages.sql) dosyasını içe aktarın. Ürün bilgileri korunur ve yeni SEO alanları boş başlar. Teslimat, iade ve iletişim sayfaları ilk kayda kadar varsayılan metinlerini gösterir.

`014_shipping_settings` kayıtlıysa [015_order_emails.sql](migrations/015_order_emails.sql) dosyasını içe aktarın. E-posta kuyruğu boş başlar. Bildirimler geçişten sonra gerçekleşen işlemler için oluşturulur.

`013_storefront_settings` kayıtlıysa [014_shipping_settings.sql](migrations/014_shipping_settings.sql) dosyasını içe aktarın. Geçiş mevcut ödeme ve sipariş toplamlarını korur. Önceden başlatılmış ödemelerde kargo bedeli 0 TL kalır. İlk kargo ayarı kaydedilene kadar yeni sepetlerde de kargo ücretsizdir.

`012_member_checkout` kayıtlıysa [013_storefront_settings.sql](migrations/013_storefront_settings.sql) dosyasını içe aktarın. Vitrin ayarları tablosu boş oluşturulur. İlk vitrin kaydına kadar ana sayfa varsayılan bannerı ve mevcut ürün sıralamasını kullanır.

`011_customer_panel` kayıtlıysa [012_member_checkout.sql](migrations/012_member_checkout.sql) dosyasını içe aktarın. Misafir favorileri için boş tablo oluşturulur ve Google girişinde ödeme dönüşü saklanır. Mevcut sepetler, favoriler ve siparişler korunur.

`010_google_signin` kayıtlıysa [011_customer_panel.sql](migrations/011_customer_panel.sql) dosyasını içe aktarın. Mevcut adres metinleri korunur, yeni adresler düzenlenebilir alanlarıyla kaydedilir. Favori listeleri boş başlar.

`009_address_book` kayıtlıysa [010_google_signin.sql](migrations/010_google_signin.sql) dosyasını içe aktarın. Mevcut hesap ve parolalar korunur. Google kimlik alanı ve süreli giriş istekleri boş başlar.

`008_product_gallery` kayıtlıysa [009_address_book.sql](migrations/009_address_book.sql) dosyasını içe aktarın. Müşterilerin adres defteri ve Türkiye adres referansı için boş tablolar oluşturulur.

`005_order_returns` kayıtlıysa [006_catalog_categories.sql](migrations/006_catalog_categories.sql) dosyasını içe aktarın. Mevcut ürünler korunur. Kategori ve ilk yayın tarihi alanları boş başlar. Mağaza sahibi katalog yönetiminden kategori ekleyip ürünleri bu kategorilerle ilişkilendirebilir. Yayın tarihi kaydedilmemiş modeller kendi arasında ürün kayıt sırasıyla gösterilir.

`006_catalog_categories` kayıtlıysa [007_brand_logos.sql](migrations/007_brand_logos.sql) dosyasını içe aktarın. Mevcut marka kayıtları korunur ve logo alanı boş başlar. Marka logoları katalog yönetiminden atanır.

`007_brand_logos` kayıtlıysa [008_product_gallery.sql](migrations/008_product_gallery.sql) dosyasını içe aktarın. Mevcut kapak fotoğrafları ve ürün kayıtları korunur. Ek fotoğraflar ürün düzenleme ekranından yönetilir.

`004_order_shipping` kayıtlıysa [005_order_returns.sql](migrations/005_order_returns.sql) dosyasını içe aktarın. Yeni iade talepleri ve işlem geçmişi boş başlar. Önceden kaydedilmiş stok hareketlerinde iade bağlantısı boş kalır.

`003_payments_orders` sürümünden yükseltirken önce [004_order_shipping.sql](migrations/004_order_shipping.sql) dosyasını içe aktarın. Bu geçiş mevcut sipariş durumlarını ve tutarlarını korur. Firma, takip kodu ve tarih alanları eski siparişlerde boş başlar.

Üçüncü geçiş ödeme denemesini ve ödeme anındaki ürün satırlarını saklar. Stok hareketlerinde sipariş bağlantısı ve otomatik satış için boş bırakılabilen personel alanı ekler. Önceden kaydedilmiş hareketlerde personel bilgisi korunur ve sipariş alanı boş kalır.

1. Uygulama yazmalarını durdurun, özel yedek alın ve yedeğin ayrı bir veritabanına geri yüklenebildiğini doğrulayın.
2. Yukarıdaki sorgunun sonucunu [migrations](migrations) klasöründeki sıralı dosya adlarıyla karşılaştırın. Sürüm değeri dosya adının `.sql` uzantısı çıkarılmış hâlidir.
3. Yalnızca kaydı bulunmayan geçişleri küçük numaradan büyüğe doğru birer birer çalıştırın. Her geçişten sonra o sürümün kaydedildiğini doğrulayın. İlk sürümü içeren bir mağazada tüm geçişler zaten kayıtlıysa işlem tamamdır.
4. Uygulamayı yeniden başlatıp sürüm kontrolünü, oturum açmayı ve katalog okumayı deneyin.

MySQL tablo değişikliklerini ayrı ayrı kalıcılaştırabilir. Geçiş kesilirse mağazayı bakımda tutun ve SQL hata mesajını özel olarak kaydedin. Kaydı eksik bir sürümün bazı tabloları oluşmuş olabilir. Geçiş öncesi yedeği ayrı bir veritabanına geri yükleyin, sorunu orada giderin ve geçişi tekrar deneyin. Şema ve işletme kayıtları doğrulandıktan sonra uygulamayı doğrulanan veritabanına yöneltin. İlk boş kurulumda bu işlem için yeni, boş bir veritabanı seçilebilir.

## Türkiye adres referansını yükleme

Ekim 2026 paketi 81 il, 973 ilçe, 73.398 mahalle ve yerleşim, 1.276.922 cadde ve sokak kaydı içerir. Mahalle dosyasındaki köy ve mevki adları ile yol türleri saklanır. Paketteki ayrı belde ve köy nüfus dosyaları adres katmanı olarak yüklenmez. Kaynağın bildirdiği kökenler Nüfus ve Vatandaşlık İşleri, TÜİK ve Harita Genel Müdürlüğüdür. Paketi yayımlayan Onur Usluca'nın MIT lisans dosyasını veri kopyalarıyla birlikte saklayın. [Sabit kaynak sürümü](https://github.com/onurusluca/turkey-geo-api/tree/e44ca84316a8b3d6ff3d9b898b806b1c3d853449), [MIT lisansı](https://github.com/onurusluca/turkey-geo-api/blob/e44ca84316a8b3d6ff3d9b898b806b1c3d853449/LICENSE)

1. cPanel Terminal veya SSH oturumunda web kökü dışında özel bir klasöre geçin. Terminal sunulmuyorsa arşivi yerelde indirip doğruladıktan sonra cPanel Dosya Yöneticisi ile özel klasöre yükleyebilirsiniz. Aşağıdaki komutlar Linux içindir.

   ```sh
   curl -fLo turkey-geo-api.tar.gz https://codeload.github.com/onurusluca/turkey-geo-api/tar.gz/e44ca84316a8b3d6ff3d9b898b806b1c3d853449
   printf '%s\n' '7d4fe1dbadd0b6b745028f6cb4157704e7eacff294a4a637c38c36e1fa118fad  turkey-geo-api.tar.gz' | sha256sum -c -
   tar -xzf turkey-geo-api.tar.gz
   ```

2. `009_address_book` sürümünün uygulandığını ve bağlantı ayarlarının hedef veritabanını gösterdiğini doğrulayın. cPanel Setup Node.js App ekranındaki komutla uygulamanın Node.js ortamını etkinleştirin ve bağımlılıkları yükleyin. Uygulamanın özel bağlantı değişkenlerini terminal oturumuna yükleyin. Doğrudan hedefe bağlanan bir terminal yoksa aynı işlemi onaylı MySQL erişimine sahip bir bakım makinesinden çalıştırın.

3. Uygulama dizininde aşağıdaki komutu açtığınız arşivin mutlak yolu ile çalıştırın. Bakım hesabı adres tablosunu okuyabilmeli, hazırlık tablosu oluşturabilmeli, yazabilmeli, yeniden adlandırabilmeli ve kaldırabilmelidir. Yenileme sırasında veritabanında ikinci adres tablosu için geçici disk alanı gerekir.

   ```sh
   npm run addresses:import -- /tam/yol/turkey-geo-api-e44ca84316a8b3d6ff3d9b898b806b1c3d853449/data/jsonl
   ```

4. Komut kaynak sayıları ve adres bağlantılarını doğrular, geçerli veri hazır olunca tabloyu tek işlemle değiştirir ve sayılarını yazdırır. Kesintiden sonra aynı veri yeniden aktarılabilir. Var olan kapı numaralarının bağlı olduğu cadde veya sokaklar korunur. Eşleşmeyen kapı numarası aktarımı durdurur. Bir kesinti geride `address_places_import_…` veya `address_places_previous_…` tablosu bırakırsa etkin bir aktarım olmadığını ve asıl `address_places` tablosunu doğruladıktan sonra yalnızca kalan geçici tabloyu kaldırın. Sonucu şu sorguyla kontrol edin.

   ```sql
   SELECT level, COUNT(*) AS total FROM address_places GROUP BY level;
   ```

### Yetkili kapı numarası kaynağı

Bu pakette kapı numarası bulunmaz. Yetkili kapı numarası kaynağı sağlanana kadar müşteri numarayı elle girer. Yetkili kaynak için önce kaydı doğru cadde/sokak kimliğiyle eşleştirin. Örneğin İstanbul → Kadıköy → Caferağa → Moda Caddesi zincirindeki cadde kimliği `s34-1421-40512-210123` değeridir. Bakım yazmalarını aktarım ile aynı `GET_LOCK(SHA2(CONCAT('kaya-address-places:', DATABASE()), 256), 5)` kilidi altında, aynı veritabanı bağlantısında ve tek işlemde gerçekleştirin. Kilit alınamadığında yazma işlemini iptal edin.

Aşağıdaki parametreli sorguya sırasıyla kaynağa özgü kararlı kapı kimliği, görüntülenen numara ve cadde/sokak kimliği verilir. Kapı kimliği `b` ve bir rakamla başlamalı, devamında yalnızca küçük ASCII harfleri, rakamlar ve tire olmalı, toplam uzunluğu 64 karakteri geçmemelidir. Her yeni kayıt için etkilenen satır sayısını doğrulayın ve eşleşmeyen satır varsa işlemi geri alın.

```sql
INSERT INTO address_places (id, parent_id, level, name)
SELECT ?, id, 'door', ? FROM address_places WHERE id = ? AND level = 'street';
```

## Geliştirici doğrulaması

`node --test test/schema.test.js` paketlenen SQL'in yalnızca şema sürümü verisi içerdiğini kontrol eder. Aynı komut gerçek veritabanı karşılaştırmasını da çalıştırabilir. Bunun için ayrı bir yerel MySQL/MariaDB örneğinde `KAYA_SCHEMA_TEST_PORT`, `KAYA_SCHEMA_TEST_USER` ve `KAYA_SCHEMA_TEST_PASSWORD` süreç değişkenlerini tanımlayın. Test hesabı geçici veritabanı oluşturma ve kaldırma yetkisine ihtiyaç duyar. Test yalnızca `127.0.0.1` adresine bağlanır.

Test temiz SQL ile sıralı geçişlerin tablo, sütun, indeks ve kısıtlarını karşılaştırır. Önceki sürümlerden yükseltirken fiyatı, fiziksel stoğu, personel hareketini ve aktif rezervasyonu kontrol eder. İade talebi ve stok hareketi tekrarlarını engelleyen kısıtları da sınar. Aynı ortam değişkenleriyle `npm test` bağımsız bağlantı havuzlarından eşzamanlı rezervasyon ve ödeme bildirimi göndererek sipariş sayısını, stok hareketlerini ve gecikmiş tahsilatların sonucunu sınar.
