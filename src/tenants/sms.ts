export interface SmsMessage {
  readonly phone: string;
  readonly code: string;
  readonly tenant: string;
  readonly hostname: string | null;
}

export interface SmsDelivery {
  readonly provider: "http" | "stub";
  readonly echoed: boolean;
}

export interface SmsSender {
  send(message: SmsMessage): Promise<SmsDelivery>;
  readonly echoCodes: boolean;
}

export function smsConfigFromEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
): { url: string | null; token: string | null; echo: boolean } {
  const url = String(environment.PERPAY_SMS_URL ?? "").trim() || null;
  const token = String(environment.PERPAY_SMS_TOKEN ?? "").trim() || null;
  const echo = environment.PERPAY_SMS_STUB_ECHO === "true";
  return { url, token, echo };
}

export class HttpSmsSender implements SmsSender {
  readonly echoCodes: boolean;
  readonly #url: string;
  readonly #token: string | null;
  readonly #fetchImpl: typeof fetch;

  constructor(
    url: string,
    token: string | null,
    echoCodes = false,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.#url = url;
    this.#token = token;
    this.echoCodes = echoCodes;
    this.#fetchImpl = fetchImpl;
  }

  async send(message: SmsMessage): Promise<SmsDelivery> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.#token) headers.authorization = `Bearer ${this.#token}`;
    const response = await this.#fetchImpl(this.#url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      throw new Error(`sms_http_${response.status}`);
    }
    return { provider: "http", echoed: false };
  }
}

export class StubSmsSender implements SmsSender {
  readonly echoCodes: boolean;
  readonly sent: SmsMessage[] = [];

  constructor(echoCodes = false) {
    this.echoCodes = echoCodes;
  }

  async send(message: SmsMessage): Promise<SmsDelivery> {
    this.sent.push(message);
    console.info(
      JSON.stringify({
        level: "info",
        event: "sms_stub",
        phone_suffix: message.phone.slice(-4),
        tenant: message.tenant,
        hostname: message.hostname,
        echoed: this.echoCodes,
      }),
    );
    return { provider: "stub", echoed: this.echoCodes };
  }
}

export function createSmsSender(
  environment: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): SmsSender {
  const config = smsConfigFromEnvironment(environment);
  if (config.url) return new HttpSmsSender(config.url, config.token, config.echo, fetchImpl);
  return new StubSmsSender(config.echo);
}
