# Andırın VOX Android APK ve saha testi hazırlığı

Andırın VOX APK’sını bu Mobile projesinde Manus proje panosundaki Android APK (Personal Use) akışından üretin. Android Studio ve `adb`, bulut derlemesi için zorunlu değildir; iki gerçek telefona yükleme, log alma ve saha sorunlarını ayıklama için bilgisayara kurulur. Proje özel Kotlin/Expo modülü içerdiğinden Expo Go ile yapılan önizleme, APK’nın yerel radyo, hotspot veya canlı konum davranışını doğrulamaz.

## Projenin mevcut Android ayarları

Proje Expo SDK `~58.1.5` ve React Native `0.88.2` kullanıyor. Özel `modules/vox-radio` modülü Kotlin kodu içeriyor. Android minimum sürümü API 24’tür. Canlı paylaşım `location` türündeki foreground service ile çalışır; uygulama manifestinde konum foreground-service, yaklaşık/precise konum, mikrofon ve medya oynatma izinleri tanımlıdır. Android 13 ve üzerindeki Wi‑Fi erişim noktası akışı `NEARBY_WIFI_DEVICES` iznini kullanır.

Çalışma ağacında `eas.json` yoktur. Bu talimatlarda doğrudan EAS CLI veya yerel release derlemesi kullanılmaz; proje için Manus panosundaki Android APK akışını kullanın. APK akışı bir build profili isterse, Expo profillerinde kurulum APK’sı `android.buildType: "apk"` ile belirtilir.[5][6]

## 1. Bilgisayarı hazırlayın

Android Studio’nun güncel kararlı sürümünü [resmî Android Studio sayfasından](https://developer.android.com/studio/install) kurun. Kurulum sihirbazının Android SDK’yı indirmesine izin verin. Android Studio’yu açın ve **Tools → SDK Manager** bölümünden Android SDK Platform, Android SDK Build-Tools, Android SDK Platform-Tools ve Android SDK Command-line Tools bileşenlerini yükleyin.[1][2]

SDK Manager’daki **Android SDK Location** yolunu not edin. `adb` Platform-Tools paketinin içindedir. Android Studio bu dizini terminalin `PATH` değişkenine eklemediyse, test komutlarını Platform-Tools dizinindeki terminalde çalıştırın. Kurulumu doğrulayın:

```bash
adb version
```

Windows kullanıyorsanız USB ile hata ayıklamak için cihaz üreticisinin USB sürücüsünü veya Android Studio’daki Google USB Driver’ı da kurun. Android Studio Emulator isteğe bağlıdır. Bu projedeki hotspot, multicast, GPS ve OEM güç yönetimi davranışları fiziksel telefonlarda doğrulanmalıdır.

Kaynak kodu bilgisayarda kontrol edecekseniz Node.js 22 ve projedeki `pnpm@9.12.0` kullanın. Android Studio’nun derleyici Java sürümü SDK 58’in Expo build imajında Java 17’dir. Manus panosundaki sunucu derlemesi için bilgisayara JDK kurmanız gerekmez.[4]

## 2. Derlenecek kodu ve APK akışını hazırlayın

1. Andırın VOX projesinde son kaynak değişikliklerinin **Version History** içinde kaydedilmiş bir sürüm olduğuna bakın. Henüz kaydedilmemiş değişiklikleri içeren APK, son düzenlemeleri taşımayabilir.
2. Proje panosunda Android için **APK (Personal Use)** derlemesini başlatın. Ekran adı değişmişse Android test/kişisel kullanım için APK üreten seçeneği kullanın.
3. Derleme ayrıntılarında sonuç dosyasının `.apk` olduğunu doğrulayın. `.aab` Google Play yükleme paketi içindir ve telefona doğrudan APK gibi kurulmaz.[5]
4. Derleme başarısız olursa Build ayrıntılarındaki ilk Gradle/Kotlin hatasını ve ilgili log bölümünü kaydedin. Önceki satırlardaki uyarıları kök neden sanmayın. Uygulama anahtarını, imzalama parolasını veya HMAC ortak anahtarını sohbete yapıştırmayın.

Bu projede `eas.json` bulunmadığından APK profiliyle ilgili bir panel hatası alınırsa doğrudan `eas build` çalıştırmayın. Hata metnini ve build ayrıntılarını proje kodunu düzeltmek için kullanın; derlemeyi yine proje panosundan başlatın.

## 3. İki telefonu yüklemeye hazırlayın

İki fiziksel Android telefon, iki USB kablosu, şarj veya yeterli pil ve test alanında GPS erişimi hazırlayın. Önce aynı normal Wi‑Fi router’ında temel ağ testini yapın. Ardından hotspot senaryosuna geçin. Android sürümünü ve telefon üretici/modelini test kaydına yazın. En az bir Android 13+ telefonla yeni Yakındaki Wi‑Fi iznini, mümkünse Android 12 veya önceki bir cihazla geriye dönük izin akışını deneyin.

APK’yı bilgisayardan her telefona kopyalayın veya build sayfasının APK indirme bağlantısını telefonda açın. İndirdiğiniz APK’yı açın ve Android’in istediği durumda yalnızca kullandığınız dosya yöneticisi ya da tarayıcı için **Bu kaynaktan uygulama yüklemeye izin ver** seçeneğini açın. APK’yı tanımadığınız bir kaynaktan yüklemeyin. İmza uyuşmazlığı yüzünden mevcut sürüm güncellenmiyorsa uygulamayı kaldırmadan önce güvenli saklanan kanal yapılandırmasını kurtarabildiğinizi doğrulayın; uygulama kaldırma cihazda saklanan anahtarı silebilir.

USB üzerinden cihaz tanılama isterseniz her telefonda **Geliştirici seçenekleri → USB hata ayıklama** ayarını açın. Telefonu bilgisayara bağlayın, ekrandaki RSA hata ayıklama istemini onaylayın ve şu komutla görünürlüğü kontrol edin:[3]

```bash
adb devices
```

Listede `device` görünmelidir. `unauthorized` görünürse telefonu açıp RSA istemini onaylayın. Windows’ta cihaz görünmüyorsa USB sürücüsünü ve kablonun veri aktarımını desteklediğini kontrol edin. Saha sırasında ADB şart değildir; sorun kaydında Android bildirimlerini, ekran görüntüsünü ve build numarasını not edin.

## 4. İlk bağlantıyı aynı Wi‑Fi üzerinden kurun

1. Her iki telefonda aynı APK sürümünün kurulu olduğunu ve Android Wi‑Fi ayarlarında aynı yerel ağa bağlı olduklarını doğrulayın.
2. Ayarlar ekranında iki cihazda aynı kanal, grup/port, şifreleme kipi ve ortak HMAC anahtarı bulunduğunu doğrulayın. Kanalları veya ortak anahtarı sohbetten istemeyin. Uygulamanın güvenli QR/kod aktarımını kullanın ve QR görüntüsünü yalnızca güvenilir, yüz yüze ortamda gösterin; kod ortak anahtarı açık içerir.
3. Her iki telefonda Telsiz oturumunu açın ve yerel servisin hazır olduğunu bekleyin. Aktif cihazlar panelinde peer görünmesi için karşı telefonun doğrulanmış heartbeat göndermesi gerekir. Yaklaşık 10 saniye bekleyin.
4. Aktif peer yoksa önce telefonların aynı IP ağına bağlı olduğunu, kanal ve anahtar ayarlarının aynı olduğunu kontrol edin. Misafir Wi‑Fi, AP isolation veya multicast kısıtlaması peer trafiğini engelleyebilir. Uygulama ağ yalıtımını değiştirmez ve unicast yedek yolu sağlamaz.

Yerel servis hazır göstergesi tek başına başka bir telefon bulunduğu anlamına gelmez. Wi‑Fi veya hotspot algılanmıyorsa uygulamadaki cihaz paneli bunu eş sayısından ayrı göstermelidir.

## 5. Uygulama hotspot’u sınayın

İlk testte doğrulanmış aynı Wi‑Fi bağlantısını çalıştırdıktan sonra ikinci testte Telefon A’da Ayarlar → **Hotspot oluştur** seçeneğini kullanın. Android’in istediği Yakındaki Wi‑Fi iznini verin. Telefon B’de sistem Wi‑Fi ayarlarını açıp Telefon A’nın ağına katılın veya uygulamadaki Wi‑Fi QR’ını okutun. Telefon B sessizce ya da uygulama tarafından otomatik bağlanmaz; kullanıcı Android sistem akışında ağa katılmalıdır.

Bu uygulama hotspot’u yerel-only ağdır; internet sağlamaz. Harita karoları internet yoksa yüklenmeyebilir, ancak canlı koordinat marker’ları yerel ağ üzerinden yine görünmelidir. Hotspot peer göstermiyorsa, aynı iki telefonla ortak router testini tekrarlayın. Router çalışıp hotspot çalışmıyorsa üretici hotspot’undaki multicast/AP isolation davranışını test kaydına ekleyin.

Android 13 ve üstünde hotspot API’si `NEARBY_WIFI_DEVICES` runtime izni ister. Eski Android sürümlerinde kullanılan Wi‑Fi API’lerine bağlı olarak konum izni gerekebilir.[7]

## 6. Konum ve bildirim izinlerini sınayın

1. Her iki telefonda Android **Konum** hizmetini açın. Telefon A’da Arazi ekranına gidin ve canlı paylaşımı kullanıcı eylemiyle başlatın.
2. Kullanım sırasında konum izni isteminde izin verin. Test telefonunda hassas koordinat beklenecekse **Kesin konum** seçeneğinin etkin olduğunu kontrol edin.
3. Canlı paylaşım başladığında Android’in devam eden foreground-service bildirimini gördüğünüzü doğrulayın. Konum foreground service’i için manifestte `location` türü ve `FOREGROUND_SERVICE_LOCATION` izni gerekir; konum hizmeti açık olmalı ve uygulama yaklaşık veya kesin konum izni almalıdır.[8]
4. Telefon B’de Telefon A’nın canlı pinini ve doğruluk/son güncelleme bilgisini görün. Mesajlar sekmesine geçip canlı telemetrinin mesaj veya okunmamış sayaç üretmediğini doğrulayın.
5. Telefon A’da canlı paylaşımı durdurun. Telefon A’nın oturumu ve heartbeat’i açık kalırken Telefon B’de canlı marker’ın son konum güncellemesinden yaklaşık 15–20 saniye içinde kaybolduğunu kontrol edin. Peer’i tamamen kapatınca aktif peer ve marker’ın daha hızlı temizlenmesi gerekir.
6. Telefon A’da canlı paylaşım kapalıyken konum iznini reddedin veya Android Konum hizmetini kapatın. Paylaşım başlamamalı ve arayüz kapalı/başarısız durum göstermelidir.
7. Paylaşım açıkken uygulamayı arka plana alın ve ekranı kilitleyin. Bildirimi, güncellemelerin devamını ve üretici pil tasarrufu davranışını gözleyin. Canlı paylaşımı başlatırken uygulama görünür ekranda kalmalıdır; Android’in konum izni kullanımdayken geçerlidir ve konum foreground service’i arka planda başlatılamaz.[8][9]

## 7. Saha kabul kontrol listesi

| Kontrol | Beklenen sonuç |
| --- | --- |
| Wi‑Fi ve radyo oturumu kapalı | Ağ yokluğu açık görünür; aktif peer sayısı sıfırdır. |
| Wi‑Fi açık, radyo oturumu kapalı | Yerel ağ algılanabilir; aktif peer uydurulmaz. |
| İki telefon aynı LAN’da, ayarları aynı | HMAC doğrulanmış peer Telsiz ve Mesajlar’da görünür. |
| Yanlış kanal veya anahtar | Peer aktif görünmez; servis hazır göstergesi tek başına peer sayılmaz. |
| Peer oturumu kapanır | Peer aktif listeden düşer ve canlı marker kaldırılır. |
| Canlı paylaşım başlatılmamış | Telefonun konumu karşı telefona gönderilmez. |
| İzinli canlı paylaşım | Aktif eşin konumu Arazi haritasında güncellenir; mesaj/unread artmaz. |
| Canlı paylaşım durdurulur, radyo sürer | Bildirim konum paylaşımının durduğunu gösterir; eski marker 15–20 saniye içinde silinir. |
| Hotspot ağı | Kullanıcı B’yi Android Wi‑Fi ayarından ağa katar; internet beklenmez. |
| İzin reddi veya Konum kapalı | Konum paylaşımı açılmaz; uygulama kapalı durumu bildirir. |
| Uygulama arka planda/ekran kilitli | Devam eden bildirim ve OEM’e bağlı servis davranışı kaydedilir. |

Bu uygulama sertifikalı acil durum telsizi değildir. Saha kabulünü kritik iletişim için tek güvenlik yöntemi olarak kullanmayın. Özellikle üreticiye özel pil politikası, hotspot multicast erişimi ve ekran kilidinde servis devamı cihaz modeline göre değişebilir.

## 8. Hata kaydı ve tanılama

Her denemede APK build kimliğini/tarihini, telefon üreticisi ve modelini, Android sürümünü, hangi telefonun hotspot verdiğini, izin seçimlerini ve görülen son durumu kaydedin. Hata anında ekran görüntüsü alın. USB tanılaması açıksa Android Studio **Logcat** ekranında `FATAL EXCEPTION`, `SecurityException`, `ForegroundServiceStartNotAllowedException`, `VoxRadio` veya konum servis hatalarını arayın. Ham log paylaşırken kişisel koordinatları, SSID/parolayı, QR/kod içindeki ortak anahtarı ve erişim belirteçlerini silin.

## Kaynaklar

[1]: https://developer.android.com/studio/install "Android Studio kurulumu"
[2]: https://developer.android.com/studio/intro/update "Android SDK Manager ve araç paketleri"
[3]: https://developer.android.com/tools/adb "Android Debug Bridge ve cihaz bağlantısı"
[4]: https://docs.expo.dev/build-reference/infrastructure/ "Expo Android build imajları"
[5]: https://docs.expo.dev/build-reference/apk/ "Expo APK derlemesi ve cihaza kurulum"
[6]: https://docs.expo.dev/build/eas-json/ "Expo build profilleri"
[7]: https://developer.android.com/develop/connectivity/wifi/wifi-permissions "Yakındaki Wi‑Fi cihazları izni"
[8]: https://developer.android.com/develop/background-work/services/fgs/service-types "Foreground service türleri ve konum gereksinimleri"
[9]: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start "Foreground service arka plan başlatma kısıtları"
