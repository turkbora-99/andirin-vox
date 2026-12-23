# Andırın VOX — Saha Tasarım Sistemi

## Görsel dil

Koyu taktik saha paneli ile ölçüm cihazı HUD'ının dengesi: cam efekti sınırlı, veri/eylem ön planda. Renk, şekil ve kısa metin birlikte kullanılır; renk tek başına durum anlatmaz. Harita tam görünür kalır, birincil PTT tek elle ve yüksek kontrastla kullanılabilir.

## Renk tokenları

| Token | Değer | Kullanım |
| --- | --- | --- |
| `background` | `#071018` | Ekran zemini |
| `surface` | `#0E1A24` | Kartlar ve tab bar |
| `raised` | `#12222D` | Alanlar ve iç yüzeyler |
| `elevated` | `#172B36` | Modal, toast ve yüzen HUD |
| `border` | `#20323D` | İnce ayırıcılar |
| `text` | `#EAF4F6` | Ana metin |
| `muted` | `#A4B6BE` | Yardımcı metin; küçük puntoda kullanma |
| `dim` | `#718690` | İkincil telemetri |
| `cyan` | `#37E6D0` | Bağlantı, koordinat ve eylem |
| `lime` | `#D9F26B` | Hazır/boşta |
| `green` | `#53DEA2` | Alım/dinleme |
| `coral` | `#FF6B63` | TX, kritik alarm, bağlantı hatası |
| `amber` | `#F4B85B` | Meşgul, uyarı, belirsiz/ölçülmeyen |

## Tipografi ve veri sunumu

Yazı tipi native sistem sans-serif; yeni font indirmesi yoktur. Monospaced/tabular rakam yalnızca ID, süre, koordinat, mesafe, kerteriz, dBFS ve RTT için kullanılır.

| Stil | Boyut / ağırlık | Kullanım |
| --- | --- | --- |
| `micro` | 9 / 800 | HUD etiketi ve kısa sayaç |
| `caption` | 11 / 600 | Yardımcı durum |
| `body` | 14 / 500 | Mesaj ve temel açıklama |
| `section` | 16 / 800 | Kart başlığı |
| `screen` | 20 / 900 | Tek satır ekran/HUD başlığı |
| `metric` | 24 / 800 | Öne çıkan telemetri |

Uzun kart paragrafları yerine kısa durum etiketi + `i` bilgi modalı. Telemetri bilinmiyorsa `—`/`ÖLÇÜLMÜYOR`; demo veya ağ verisi uydurulmaz.

## Boşluk ve geometri

Aralık ölçeği `4, 8, 12, 16, 24, 32 dp`. Köşe tokenları: `10 dp` kompakt kontrol, `14 dp` form/rozet, `18 dp` kart, `999 dp` kapsül. Standart dokunma alanı en az `48×48 dp`; birincil PTT hedefi en az `88×88 dp`. Kenarlık 1 dp; parıltı yalnızca aktif TX/bağlantıda ve metin okunurluğunu bozmayacak kadar.

## Durum rozetleri

| Durum | Renk | Metin |
| --- | --- | --- |
| Bağlı/boşta | Lime | `HAZIR` |
| Yerel ağ bağlanıyor | Amber | `BAĞLANIYOR` |
| Yayın | Coral | `TX · YAYINDA` |
| Alım | Green | `RX · DİNLİYOR` |
| Kanal dolu | Amber | `MEŞGUL` |
| Demo | Amber | `DEMO · LAN YOK` |
| Hata | Coral | `HATA` |
| Bilinmeyen ağ niteliği | Muted/Amber | `DOĞRULANMADI` |

Her rozetin yanında LED/nokta ve ekran okuyucu etiketi vardır. Eylem düğmeleri için basılı, devre dışı ve kilitli görünüm farklıdır.

## Saha düzeni

- Tüm sekmelerde safe-area/status-bar altından başlayan sabit tek satır: çağrı kodu, kanal, bağlantı LED’i, bilgi eylemi.
- Tab bar sabit; içerik onun güvenli alanında kalır. Arazi haritası HUD satırı ile tab bar arasında kalan tüm yüksekliği kullanır.
- Harita kontrolleri yarı saydam, yüksek kontrastlı yüzen kapsüllerde; atıf harita üzerinde kalıcıdır.
- PTT için basılı-tut varsayılandır. Kilit mandalı açıkça gösterilir, 30 sn donanım servis sınırı vardır ve otomatik bırakma her zaman etkindir.
