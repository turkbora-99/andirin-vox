# Andırın VOX WAN signaling ve Coturn dağıtımı

Bu paket, Express HTTP sunucusuna eklenen geçici WebSocket sinyallemesini ve TURN REST kimlik bilgisi uç noktasını Docker Compose, Coturn ve Caddy ile kendi sunucunuzda çalıştırmak içindir. SDP/ICE uygulama sunucusunda yalnızca bellekten eşe iletilir; kalıcı oda/peer/proof kaydı tutulmaz. Ham telsiz/channel key sunucuya gönderilmez, sunucuda saklanmaz, loglanmaz veya yanıtta dönmez. Bu çalışma sırasında gerçek sunucu, alan adı veya kimlik bilgisi tanımlanmadı; Compose/Docker veya ücretli bir hizmet başlatılmadı.

## Gereksinimler ve dağıtım

- Docker Engine ve Docker Compose v2 yüklü, internete açık bir Linux sunucusu. Compose ağı `172.30.0.0/24` alt ağını kullanır; bu aralık sunucu/ağ ortamınızda zaten kullanılıyorsa Compose dosyasındaki subnet ve üç sabit servis adresini, backend'in `WAN_TRUSTED_PROXY_ADDRESSES` değerini ve aşağıdaki Caddy adresini birlikte boş bir özel IPv4 aralığına taşıyın.
- `DOMAIN` için bu sunucunun genel IP'sine yönlenen DNS A/AAAA kaydı. Caddy, HTTP-01/TLS-ALPN doğrulaması için 80 ve 443/TCP'ye erişebilmelidir.
- Genel IP üzerinde 3478/UDP ve 3478/TCP ile 49160–49200/UDP giriş trafiğine izin veren güvenlik duvarı/NAT. TURN doğrudan sunucuya açılır; Caddy üzerinden geçmez.
- `deployment/.env.example` dosyasını sunucuda `.env` olarak kopyalayın ve örnekleri kendi ortamınıza göre değiştirin. Kaynak kod deposuna `.env` eklemeyin.

```sh
cd deployment
cp .env.example .env
# .env içindeki tüm değerleri güvenli şekilde düzenleyin.
docker compose --env-file .env config
```

`TURN_SHARED_SECRET` için en az 32 rastgele baytlık hex değer üretin; aynı değeri API ve Coturn kullanır. Örneğin sunucuda `openssl rand -hex 32` ile üretebilirsiniz. Secret'ı repo, istemci uygulaması veya loglara koymayın; döndürürken backend ile Coturn'i birlikte yeniden başlatın. `TURN_EXTERNAL_IP`, Coturn'in duyuracağı genel IP olmalıdır. NAT arkasında, kullandığınız ağ topolojisine göre Coturn `external-ip=genel_ip/özel_ip` eşlemesini ve relay port yönlendirmesini yapılandırın; örnek yapılandırma tek genel IP içindir. `TURN_URLS` hostu DNS ile aynı olmalı. `ALLOWED_ORIGINS` tam origin değerlerinden (şema, host ve gerekirse port) oluşan virgülle ayrılmış listedir; path eklemeyin. Mobil istemciler `Origin` başlığı göndermeyebilir; gönderilen Origin mutlaka allowlist'te olmalıdır.

Caddy, genel HTTPS/WSS trafiğinde TLS'i sonlandırır ve sertifikayı otomatik yönetir. Bu Coturn örneği TURN/UDP ve TURN/TCP dinler, TURN/TLS dinleyicisi yapılandırmaz. TURN/TLS gerekiyorsa Coturn sertifikası, anahtarı, TLS portları, firewall ve istemcideki `turns:` URL'leri ayrıca yapılandırılmalıdır. TLS'i kapatmayın; istemci-sunucu signaling bağlantısı `wss://` kullanmalıdır.

Konfigürasyonu doğruladıktan sonra sunucu yöneticisi şu komutla dağıtımı başlatabilir:

```sh
docker compose --env-file .env up -d --build
```

Loglar uygulama mesaj payload'ı veya room proof içermez; yine de işletim sistemi, reverse proxy ve Docker log saklama ilkelerini ayrıca yönetin. Caddy yalnız kendi `172.30.0.2` iç ağ adresinden gelen `X-Real-IP` değerini güvenilir kabul eder ve bu başlığı istemcinin gerçek adresiyle yeniden yazar; başka proxy kurulumlarında yalnız kesin proxy IP'sini güvenilir listeye ekleyin. `X-Forwarded-For` doğrudan güvenilmez. Böylece proxy arkasındaki istemciler ortak proxy IP kotasını paylaşmaz. Güncellemede `docker compose --env-file .env pull` (Caddy/Coturn imajları) ve `docker compose --env-file .env up -d --build` kullanılabilir. Otomatik güvenlik güncellemesi için imaj sürümlerini düzenli kontrol edin; üretimde imajları kontrollü sürümlere sabitleyin.

## İstemci tarafı oda değerleri

İstemci, radio channel key'in UTF-8 baytlarıyla aşağıdaki HMAC-SHA256 değerlerini üretir ve 64 karakterli küçük harfli hex olarak kodlar:

```text
roomId    = HMAC-SHA256(channel-key-UTF8, "andirinvox-room-v1|${group}|${port}|${channel}")
roomProof = HMAC-SHA256(channel-key-UTF8, "andirinvox-room-proof-v1|${group}|${port}|${channel}")
```

Ham channel key hiçbir HTTP/WebSocket isteğine eklenmemelidir. Sunucu, ilk proof'un gerçekten telsiz anahtarından türetildiğini doğrulayamaz; `roomProof` bir **bearer room capability**'dir. Paylaşılan key'i bilen ve geçerli capability/aktif peer değerlerine erişebilen yetkili bir grup üyesi aynı odaya katılabilir; bu protokol istasyon kimliği, üyelik iptali veya güçlü kimlik doğrulaması sağlamaz. Radyo içeriğinin gizliliği uygulamadaki AES-GCM şifrelemesine dayanır; signaling sunucusu bu şifreleme sınırının yerine geçmez.

## HTTP: TURN kimlik bilgileri

`POST /api/wan/turn-credentials` yalnızca tam olarak şu JSON alanlarını kabul eder; eksik veya ek alanlar (ham radio/channel key dahil) reddedilir:

```json
{
  "roomId": "<64 küçük harfli hex>",
  "roomProof": "<64 küçük harfli hex>",
  "peerId": "station-1"
}
```

`roomId` ve `roomProof` 64 küçük harfli hex karakter olmalı; `peerId` 1–32 UTF-8 bayt olmalıdır. İstek yalnızca o peer WebSocket üzerinden odaya başarıyla katıldıktan sonra ve aynı room proof ile kabul edilir. Önce katılmadan TURN kimliği alınamaz; proof uyuşmazlığı veya aktif olmayan peer reddedilir. Konfigürasyon eksik/geçersizse 503 döner. Origin allowlist, IP başına dakikada 30 TURN isteği ve başarılı yanıtta `Cache-Control: no-store` uygulanır.

Başarılı yanıtta `iceServers`, Coturn REST HMAC-SHA1 kimlik bilgisi ve `ttlSeconds` döner (varsayılan 600 saniye, yapılandırılabilir aralık 60–3600 saniye). Coturn kullanıcı adı `son_kullanma_unix_zamanı:roomId:peerId` biçimindedir; peer ID'nin dahil edilmesi `user-quota` değerinin eş başına uygulanmasını sağlar. Ham proof ve radio key yanıtta bulunmaz. TURN kimlik bilgisi ömrü bittikten sonra istemci yeniden istek göndermelidir; bunun için hâlâ aktif ve yetkili bir signaling peer olmalıdır.

## WebSocket protokolü

TLS sonlandırmasından sonra `wss://DOMAIN/api/wan-signaling` adresine bağlanın. Mesajlar UTF-8 JSON metni olmalı ve 64 KiB'ı aşmamalıdır. İlk mesaj, alanları tam olarak şu şekilde olan join mesajıdır:

```json
{
  "type": "join",
  "roomId": "<64 küçük harfli hex>",
  "peerId": "station-1",
  "roomProof": "<64 küçük harfli hex>"
}
```

Başarılı join sonrası sunucu `joined` yanıtı ve mevcut `peers` listesini verir; diğer üyeler `peer-joined`/`peer-left` bildirimleri alır. Bir odada en çok 8 eş (bu cihaz dahil) ve her eş kimliği için tek bağlantı vardır; native istemci en çok 7 uzak eşi kabul eder. Oda proof'u yalnız SHA-256 özetiyle backend süreci belleğinde tutulur; proof karşılaştırması sabit zamanlı yapılır. Son eş ayrıldığında oda/proof özeti silinir. Oda durumu ve signaling payload'ları kalıcı depolanmaz; bu nedenle tek backend örneği gerekir.

Katılan eşler yalnız aynı odadaki başka bir üyeye SDP/ICE gönderebilir:

```json
{"type":"offer","roomId":"<oda>","to":"station-2","payload":{"type":"offer","sdp":"v=0\\r\\n..."}}
{"type":"answer","roomId":"<oda>","to":"station-1","payload":{"type":"answer","sdp":"v=0\\r\\n..."}}
{"type":"ice","roomId":"<oda>","to":"station-1","payload":{"candidate":"candidate:...","sdpMid":"0","sdpMLineIndex":0}}
```

Sinyal sunucusu yalnız yönlendirme yapar; uygulama verisini, sohbeti, telsiz sesini, anahtarı veya SDP/ICE payload'larını kalıcı depolamaz ve payload loglamaz. İzin verilen Origin'ler dışındaki tarayıcı bağlantıları reddedilir; WebSocket el sıkışması kaynak başına dakikada 20, soket başına mesaj hızı 10 saniyede 60 mesaj sınırındadır. WebSocket ping/pong heartbeat'i yanıtsız bağlantıları kapatır. Kod `X-Forwarded-For` başlığına güvenmez; yalnız socket peer adresi tam olarak `WAN_TRUSTED_PROXY_ADDRESSES` listesinde olan proxy bağlantısında tek, geçerli `X-Real-IP` adresi kullanılır. Compose topolojisinde backend host portu yayımlanmaz, Caddy `172.30.0.2` sabit adresindedir ve bu adres backend ortamında tek güvenilir proxy olarak tanımlıdır. Caddy `X-Real-IP` başlığını gerçek istemci adresiyle yazar. Başka proxy düzenlerinde tam proxy IP'sini güvenilir listeye eklemeden forwarded adreslere güvenmeyin.

## Coturn kota ve bant genişliği sınırları

`deployment/coturn/turnserver.conf.template` düşük maliyetli başlangıç sınırları koyar:

```text
total-quota=100
user-quota=2
max-bps=128000
bps-capacity=512000
```

Coturn upstream yapılandırma açıklamalarına göre `total-quota` tüm sunucu için eşzamanlı allocation sayısını; `user-quota` kullanıcı başına eşzamanlı allocation sayısını sınırlar. `max-bps` oturum başına bayt/saniye sınırıdır ve giriş/çıkış akışları ayrı ayrı sınırlandırılır. `bps-capacity` sunucudaki tüm oturumların toplam bayt/saniye kapasitesini belirler; giriş ve çıkış yönleri ayrı değerlendirilir. Her peer'e özel TURN username kullanıldığından `user-quota=2` oda veya cihaz kimliği değil, REST username başınadır. Bu değerleri gerçek CPU, ağ, eşzamanlılık ve bütçeye göre ayarlayın; TURN portları/relay aralığını firewall'da sınırlandırın ve allocation, bant genişliği, log ve fatura/hosting kullanımını izleyin. Coturn kaynak açıklaması: [README.turnserver](https://github.com/coturn/coturn/blob/master/README.turnserver).

## İşletim ve doğrulama

- Backend yalnız Compose iç ağında yayınlanır; internete yalnız Caddy'nin 80/443 portlarını ve Coturn'in belirtilen portlarını açın.
- `/api/health` API sağlık kontrolüdür. WSS ve TURN ulaşılabilirliğini gerçek cihazlar ve dış ağdan ayrıca sınayın.
- Oda kaydı ve proof özeti süreç belleğinde olduğundan backend'i tek örnekte çalıştırın; yeniden başlatma odaları kapatır, yatay ölçekleme desteklenmez.
- Bu repo için `pnpm check`, `pnpm test`, `pnpm lint` yerelde çalıştırılabilir. Docker imajı oluşturma/Compose başlatma bu teslimatta yapılmadı.
