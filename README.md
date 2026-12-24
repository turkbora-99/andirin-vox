# Andırın VOX

Aynı yerel Wi‑Fi/hotspot ağındaki Android istasyonları için PTT, kısa metin ve kullanıcı isteğiyle koordinat paylaşımı sunan saha uygulaması.

## Tasarım ve ekranlar

Başlangıçta [Saha Tasarım Sistemi](docs/design-system.md) renk tokenlarını, tipografiyi, aralıkları ve durum rozetlerini tanımlar. Ardından [Ekran Bileşen Mimarisi](docs/screen-architecture.md) dört sekmenin ortak HUD'ını, bileşenlerini ve veri akışını açıklar. Refaktör edilmiş kaynak kodlar `app/(tabs)/index.tsx`, `map.tsx`, `messages.tsx` ve `settings.tsx` dosyalarındadır.

## Geliştirme ve kontroller

```bash
pnpm check
pnpm test
pnpm lint
pnpm exec expo install --check
```

`pnpm db:push` yerel PTT geliştirmesi için gerekli değildir. Web önizlemesi arayüz/demo davranışını gösterir; gerçek UDP, mikrofon veya Android servis davranışını kanıtlamaz.

İsteğe bağlı WAN/WebRTC sinyalleme ve kendi Coturn sunucusunu dağıtma adımları için [Dağıtım kılavuzu](deployment/README.md) dosyasına bakın.

## Kanal ve güvenlik

Ayarlar'da istasyon kimliği, multicast adresi (`239.255.42.1`), port (`42190`), kanal ve ortak anahtar ayarlanır. Anahtar en az 32 UTF‑8 bayt olmalıdır. Android'de SecureStore üzerinden saklanır. QR ve kopyalama kodu anahtarı açıkça içerir; kodu yalnız güvenilir istasyonlarla paylaşın.

Şifreleme kapalıyken paketler v2 + HMAC ile taşınır. İsteğe bağlı AES-GCM açıldığında v3 kullanılır. Bütün eşler aynı kipi seçmelidir. HMAC tek başına içeriği gizlemez. Ses gerçek Opus değildir; 16 kHz mono PCM16, 20 ms/640 bayt ve yaklaşık 256 kbit/s ham hız kullanır.

## Harita ve konum

Arazi sekmesi Andırın merkezi (37.57639, 36.35056) çevresinde çevrimiçi OpenTopoMap karolarını gösterir. Karolar toplu indirilmez; çevrimdışı görünürlük garantisi yoktur. Konum yalnızca kullanıcı düğmesine bastığında foreground'da alınır. Arka plan konum takibi yapılmaz.

## Android doğrulama sınırı

Native özellikler için `modules/vox-radio` içeren özel Android development build ve gerçek cihazlar gerekir. Bu Sandbox'ta Android SDK/Gradle/adb bulunmadığından native derleme, Kotlin/JUnit ve saha iletişimi doğrulanmış değildir. İki cihazlı adımlar [`docs/field-test.md`](docs/field-test.md) içindedir.

Andırın VOX yaşam güvenliği sertifikalı telsiz değildir. Kritik iletişimde onaylı yedek bir iletişim aracı kullanın.
