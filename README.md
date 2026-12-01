# Currency Compass

Live currency converter and rate explorer.
Convert an amount between 160+ currencies, then search, filter and sort every rate. Built for students, travelers and anyone sending or receiving money across borders.

| | |
|---|---|
| **Load balancer** | https://16.60.113.174 |
| Web01 | http://13.40.85.82 |
| Web02 | http://35.179.127.188 |
| **Demo video** | https://youtu.be/wjjT_tVur40 |
| **Deployed Link** |
| Credentials | None. No login is required. The API key is supplied in the submission comment. |

## Features

- **Converter:** amount, from, to and swap, with the result shown at the top and the reverse rate underneath 
- **Search:** by currency code or more (`rwf`,`franc`)
- **Filter:** all, my favorites, worth more than the base, worth less than the base.
- **Sort:** click the Code, Currency or Rate column headers (ascending and descending)
- **Favorites:** star currencies; they are remembered in the browser.
- **Error handling:** unreachable server, provider down, quota reached, invalid key, bad input and malformed responses all show a clear message with a "Try again" button. If the provider fails, the server returns its last cached rates and the page says so 
- **Load-balancer visibility:** the footer shows `Served by web-01` or `web-02` , and every response has an `X-served-By` header


## Architecture

```
Browser --> Lb01 (HAProxy :80, round robin, /api/health checks)
            ├──>Web01  (Nginx :80 --> Node app :3000)
            └──> Web02 (Nginx :80 --> Node app :3000)
            └──> ExchangeRate-API (key stays on the server)
```

The browser never talks to the external API
The Node server calls it, hides the key, caches results (60 min), validates input and rate-limits each client

## API used

**ExchangeRate-API** (v6): `/latest/{base}` for rates and `/codes` for currency names
Docs : https://www.exchangerate-api.com/docs/overview. Thank you to the ExchangeRate-API team. Rates by [Exchange Rate API](https://www.exchangerate-api.com)

Get a free key at https://www.exchangerate-api.com (the free plan is enough)

## Run locally 

Requires Node.js 18 or newer
There are no npm dependencies 

```bash
git clone https://github.com/imutabazi/currency-compass.git
cd currency-compass
cp .env.example .env        # then edit .env and paste your EXCHANGE_API_KEY
npm start                   # open http://localhost:3000
npm test                    # 6 tests using a mocked API, no key needed
```

| Variable | Purpose | Default |
|---|---|---|
| `EXCHANGE_API_KEY` | ExchangeRate-API key (required) | none |
| `PORT` | App port | 3000 |
| `SERVER_NAME` | Label shown in the footer and `X-Served-By` | hostname |
| `CACHE_TTL_MINUTES` | How long rates are cached | 60 |
| `RATE_LIMIT_PER_MIN` | Requests per client IP per minute | 120 |

## Deployment 

Run **Part A on both Web01 and Web02** (use `SERVER_NAME=web-01` and `web-02`), then **Part B on Lb01**

### Part A: web servers (Ubuntu)

```bash
ssh -i KEY.pem ubuntu@13.40.85.82
sudo apt update && sudo apt install -y nginx git curl
curl -fsSL https://deb.nodesource.com/setup_20.x |
sudo -E bash - && sudo apt install -y nodejs

sudo git clone https://github.com/imutabazi/currency-compass.git /opt/currency-compass
cd /opt/currency-compass
sudo cp .env.example .env
sudo nano .env                # set EXCHANGE_API_KEY and SERVER_NAME=web-01
sudo chown -R www-data:www-data /opt/currency-compass && sudo chmod 600 .env
```

Start the app. **With systemd:**

```bash
sudo cp deploy/currency-compass.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now currency-compass
```

**Without systemd** (for example a container): `sudo npm install -g pm2 && cd /opt/currency-compass && pm2 start server.js --name currency-compass && pm2 save`

Put Nginx in front of it:

```bash
sudo cp deploy/nginx-web.conf /etc/nginx/sites-available/currency-compass
sudo ln -sf /etc/nginx/sites-available/currency-compass /etc/nginx/sites-enabled/currency-compass
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo service nginx reload
curl -i http://localhost/api/health  # expect 200 and "servedBy":"web-01"
```

### Part B: Load balancer (Lb01)

```bash
ssh -i KEY.pem ubuntu@16.60.113.174
sudo apt update && sudo apt install -y haproxy
sudo nano /etc/haproxy/haproxy.cfg      #paste deploy/haproxy.cfg (the web server IPs are already filled in)
sudo haproxy -c -f /etc/haproxy/haproxy.cfg
sudo service haproxy restart
```

HAProxy uses `balance roundrobin` and health-checks `GET /api/health` every 5s, so a failed server is removed automatically. An Nginx alternative is in `deploy/nginx-lb.conf`

### Testing the load balancer

```bash
for i in 1 2 3 4 5 6; do curl -s http://16.60.113.174/api/health; echo; done
```

`servedBy` should alternate between `web-01` and `web-02`. In the browser, click "Refresh rates" and watch the footer change. Failover test: stop the app on Web01 (`sudo systemcl stop currency-compass`); within about 10 seconds every request is answered by `web-02`. Start it again and traffic returns to both.

### Updating the app

On one server at a time: `cd /opt/currency-compass && sudo git pull && sudo systemctl restart currency-compass`. While one server restarts, the load balancer sends traffic to the other.

## Bonus items included 

- In-memory **caching** with stale fallback; **rate limiting** 
- **Input validation** (`^[A-Z]{3}$`), safe static file serving, no `innerHTML` (XSS-safe), CSP and security headers
- **Docker:** `docker build -t currency-compass .&&
  docker run -p 3000:3000 --env-file .env currency-compass`
- **CI:** GitHub Actions runs syntax checks and tests on every push (`.github/workflows/ci.yml`) 

## Bonus items included:

- **Docker Compose (local load-balancer demo):** `docker compose up -d --build`, then open http://localhost:8080. It runs two app containers (`web-01`,`web-02`) behind HAProxy. Check it with `for i in 1 2 3 4; do curl -s http://localhost:8080/api/health; echo; done` and stop it with `docker compose down`.


## Challenges and how I solved them 

- **Keeping the API key secret.** ExchangeRate-API puts the key in the URL, so calling it from the browser would expose it. I proxy every call through the Node server and keep the key in `.env`, which is git-ignored
- **Free-plan request limit.** Every visitor would otherwise use up quota. Results are cached for an hour, and cached data is also served if the provider goes down
- **Proving the load balancer works.** Two identical servers look the same, so each one reports its name in the footer and in a response header.

## Credits 

- Exchange rate data: [ExchangeRate-API](https://www.exchangerate-api.com)
- Node.js built-in modules only; Nginx and HAProxy for serving and balancing
- Code written by Innocente MUTABAZI UMUHUZA for this assignment
  
