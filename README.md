# Andırın VOX

Aynı Wi‑Fi/hotspot yerel ağında internet olmadan PTT sesi, kısa metin ve kullanıcı isteğiyle koordinat paylaşımı için Android odaklı bir saha uygulaması.

## Geliştirme ve doğrulama

```bash
pnpm check
pnpm test
pnpm exec expo install --check
```

`pnpm db:push` bu uygulamanın yerel PTT geliştirmesi için gerekli değildir. Yönetilen veritabanı geliştirme/test/üretim için paylaşılır; şema değişikliği açıkça gerekli olmadıkça çalıştırmayın. Web önizlemesi Expo Router üzerinden arayüz/demo davranışını gösterir; gerçek UDP, mikrofon veya arka plan ses testi değildir.

Android yerel özellikleri için `modules/vox-radio` içeren özel development build ve iki gerçek Android cihaz gerekir. Expo Go'da native modül bulunmaz. Bu Sandbox'ta Android SDK/Gradle/adb olmadığı için Android derlemesi, Kotlin/JUnit testleri veya saha iletişimi doğrulanmamıştır; APK/çalışıyor iddiası yoktur. Cihaz adımları `docs/field-test.md` içindedir.

## İlk kanal kurulumu

Ayarlar'da istasyon adı, 1–32 UTF‑8 baytlık istasyon kimliği, multicast adresi (`239.255.42.1`), UDP portu (`42190`), kanal (arayüzde 1–8) ve iki cihazda aynı olacak en az 32 UTF‑8 baytlık ortak anahtar girilir. Android'de anahtar SecureStore'da tutulur. Anahtarı cihazlar arasında güvenli, bant dışı bir yöntemle paylaşın.

Wire protokolü v2'dir; eski v1 eşlerle uyumlu değildir. PTT ses profili sıkıştırmasız 16 kHz mono PCM16, 20 ms/640 bayt çerçevelerdir; bu gerçek Opus değildir. HMAC-SHA256 paketin bütünlüğünü ve ortak anahtarı bilen bir eşten gelişini doğrular, **içeriği şifrelemez**. Sıra tekrar pencereleri bellekte/sınırlı sayıda akışta tutulur; timestamp yaşı denetimi veya kalıcı replay defteri yoktur. Yerel ağdaki trafik şifreli/gizli kabul edilmemelidir.

Native Android'de PTT/metin/konum UDP multicast üzerinden eşlere gönderilir. Web/Expo Go demo eylemleri yalnızca yerel görünümü değiştirir ve ağdan yayın yapmaz.

## Arazi haritası ve konum

Harita Andırın merkezinde (37.57639, 36.35056) OpenTopoMap topoğrafik karolarını gösterir. Karolar internet ister; toplu çevrimdışı indirme yapılmaz. Atıf harita üzerinde ve altında görünür: © OpenStreetMap katkıcıları, SRTM ve © OpenTopoMap (CC BY-SA 3.0). Konum yalnızca kullanıcı düğmeye bastığında foreground'da alınır; GPS ve LAN telsiz akışı haritadan bağımsızdır.

## Kaynaklar

- `requirements.md`: ürün davranışı, sınırlar ve kabul kapsamı.
- `architecture.md`: protokol v2, bileşenler ve Android yaşam döngüsü.
- `docs/references.md`: harita ve platform kaynakları.
- `docs/field-test.md`: iki cihazlı Android saha kontrol formu; henüz doldurulmadı/doğrulanmadı.

Andırın VOX yaşam güvenliği sertifikalı telsiz değildir. Kritik iletişimde onaylı yedek bir iletişim aracı kullanın.
