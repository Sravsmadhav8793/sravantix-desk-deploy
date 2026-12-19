# Automatic WhatsApp reminders (WhatsApp Business, Meta Cloud API)

The code is already in Desk Cloud. It stays OFF until you add one file on the server. Until then the
Reminders screen only has the "Open WhatsApp" button (you press Send yourself).

## What you need (you do these, the app cannot do them for you)
1. A Meta Business account (business.facebook.com) and business verification.
2. A WhatsApp Business Account with one phone number that is NOT already used in the normal WhatsApp app.
3. In developers.facebook.com: create an app of type Business, add the WhatsApp product, and note
   - the **Phone number ID**
   - the **WhatsApp Business Account ID**
4. A permanent token: Business settings > Users > System users > add a system user > Generate token with
   `whatsapp_business_messaging` and `whatsapp_business_management`. Keep it secret.
5. Submit the templates in `cloud/wa_templates.json` (Business Manager > WhatsApp Manager > Message templates, or the
   `POST /{WABA-ID}/message_templates` API). They are category UTILITY. Wait for "Approved".

## Cost (check Meta's rate card, it changes)
Meta bills per delivered template message. Utility messages to India were about Rs. 0.115 each in 2026,
marketing about Rs. 0.86, plus 18% GST. Using Meta's Cloud API directly adds no provider fee. A provider
(AiSensy, Interakt, WATI, Gupshup) adds its own plan fee or markup but gives a ready dashboard.

## Turn it on (on the droplet)
Create `/data/wa.json` (the same folder that holds cloud.db), readable by root only:

    {
      "mode": "test",
      "phone_number_id": "PASTE-PHONE-NUMBER-ID",
      "token": "PASTE-TOKEN",
      "verify_token": "any-long-random-text-you-choose",
      "app_secret": "PASTE-APP-SECRET-FROM-META-APP-SETTINGS"
    }

    chmod 600 /data/wa.json

- `"mode": "test"`: nothing is sent. Each message is written to `/data/wa-test.log`. Try the whole flow first.
- Change to `"mode": "live"` when the templates are approved. No restart is needed; the file is read on every send.
- Webhook (so STOP replies and delivery status come back): in the Meta app, WhatsApp > Configuration, set the
  callback URL to `https://desk.sravantix.com/hooks/whatsapp`, the verify token to the same `verify_token`, and
  subscribe to `messages`. Without `app_secret` the webhook is refused on purpose.

## Rules the app enforces
- Only the three approved templates can be sent. There is no free-text sending.
- Owner or accountant only. The person must tick that the customer agreed to receive WhatsApp messages.
- A number that replied STOP is never messaged again (the owner can restore it).
- Same template to the same number: at most once in 20 hours. At most 300 messages a day.
- Every send and refusal is in the audit log. The token is never shown in the app or the logs.

## Not done here
Telugu, Hindi and Kannada versions of the templates. Each language needs its own approved template and a native speaker's proofreading.
