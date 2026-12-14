const db = require('../../config/database');
const { getExternalApi, getExternalApiWithEndpoints } = require('../../repositories/external_api_repository');
const { sendBroadcast, saveBroadcastMessage } = require('../../repositories/broadcast_repository');
const { buildWappinTemplateComponents } = require('./utils/content_utility');
const { insertApiLog } = require('../../repositories/log_repository');
const { isKnexTransaction, withDbRetry } = require('../../helpers/db_retry');

const DateTime = require('luxon').DateTime;

const EXTERNAL_API_PROVIDER = 'wappin';

const wappinApiBaseUrl = (baseUrl) => (baseUrl || '').replace('{subdomain}', 'api');

class WappinService {
    constructor(integration) {
        this.integration = integration;
        this.api = null;
        this.sendMessageApiUrl = null;
        this.getTokenApiUrl = null;
        this.baseUri = '';
        this.db = db;
    }

    async init(trx = this.db) {
        this.api = await getExternalApi({ category: 'channel', provider: EXTERNAL_API_PROVIDER }, trx);
        this.sendMessageApiUrl = await getExternalApiWithEndpoints(
            { category: 'channel', provider: EXTERNAL_API_PROVIDER },
            { name: 'v1-messages' },
            trx
        );
        this.getTokenApiUrl = await getExternalApiWithEndpoints(
            { category: 'channel', provider: EXTERNAL_API_PROVIDER },
            { name: 'v1-users-login' },
            trx
        );
        this.baseUri = wappinApiBaseUrl(this.api?.base_url || '');
    }

    async handle(phone, request, optional, trx = null) {
        this.trx = trx;
        try {
            this.integration = await this.ensureTokenApi(this.integration);
        } catch (error) {
            console.error('Failed to get Wappin API token:', error);
            throw error;
        }

        const languageCode = request.template?.language ?? request.template?.languange ?? 'id';
        const components = buildWappinTemplateComponents(optional);
        const payload = {
            to: phone,
            type: 'template',
            template: {
                name: request.template?.template_name,
                language: {
                    policy: 'deterministic',
                    code: languageCode,
                },
            },
        };
        if (components.length) {
            payload.template.components = components;
        }

        const authHeader = this.getAuthHeader(this.integration?.integration_data || {});
        const url = this.baseUri + (this.sendMessageApiUrl?.endpoint || '');
        let response = null;
        try {
            response = await sendBroadcast(this.sendMessageApiUrl?.method, url, {
                headers: authHeader,
                json: payload,
                responseType: 'json',
            });
        } catch (error) {
            const err = error.response?.body || error.message;
            console.error('Failed to send broadcast:', err);

            await insertApiLog({
                app_id: request.app_id,
                request: JSON.stringify(payload),
                response: JSON.stringify(err),
                number: phone,
                url,
            }, trx);

            throw error;
        }

        let status = 'failed';
        let messageId = null;
        let message = null;
        let waId = null;

        if (response?.messages?.length) {
            status = 'sent';
            messageId = response.messages[0]?.id ?? null;
            waId = response.contacts?.[0]?.wa_id ?? null;
        } else if (response?.error) {
            message = response.error.message || JSON.stringify(response.error);
        }

        const resData = {
            to: phone,
            msgId: messageId,
            status,
            trxId: waId,
            timestamp: DateTime.now().toFormat('yyyy-MM-dd HH:mm:ss'),
            message: message ?? 'null',
        };

        await saveBroadcastMessage(request, resData, payload, trx);

        return resData;
    }

    getAuthHeader(integration_data = {}) {
        const token = integration_data.tokenSWC ?? null;
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
            headers.Authorization = 'Bearer ' + token;
        }
        return headers;
    }

    async ensureTokenApi(integration) {
        const tokenData = integration.integration_data || {};

        if (tokenData.tokenSWC && tokenData.tokenSWCExpired) {
            const now = DateTime.now().setZone('Asia/Jakarta');
            let expiresAt = DateTime.fromISO(tokenData.tokenSWCExpired, { zone: 'Asia/Jakarta' });
            if (!expiresAt.isValid) {
                expiresAt = DateTime.fromSQL(tokenData.tokenSWCExpired, { zone: 'Asia/Jakarta' });
            }

            if (expiresAt.isValid && expiresAt.diff(now, 'hours').hours > 0) {
                return integration;
            }
        }

        return this.refreshTokenApi(integration);
    }

    async refreshTokenApi(integration) {
        const data = integration.integration_data || {};
        const username = data.username;
        const password = data.password;
        if (!username || !password) {
            throw new Error(
                `Wappin SWC credentials missing for integration=${integration.id} (username/password)`
            );
        }

        const auth = Buffer.from(`${username}:${password}`).toString('base64');
        const url = `${this.baseUri}${this.getTokenApiUrl?.endpoint || ''}`;
        const method = this.getTokenApiUrl?.method || 'POST';

        const response = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${auth}`,
            },
        });

        const rawBody = await response.text();
        let responseData;
        try {
            responseData = JSON.parse(rawBody);
        } catch {
            throw new Error(
                `Wappin login-swc returned non-JSON (HTTP ${response.status}) ${url}: ${rawBody.slice(0, 200)}`
            );
        }

        if (!response.ok) {
            throw new Error(
                `Wappin login-swc failed (HTTP ${response.status}) ${url}: ${rawBody.slice(0, 200)}`
            );
        }

        return this.saveTokenApi(integration, responseData);
    }

    async saveTokenApi(integration, response) {
        const user = response?.users?.[0];
        if (!user?.token) {
            throw new Error(`Wappin login-swc response missing token for integration=${integration.id}`);
        }

        const data = integration.integration_data || {};
        data.tokenSWC = user.token;
        data.tokenSWCExpired = user.expired_after;
        integration.integration_data = data;

        const query = this.trx || this.db;
        const updateToken = () => query('omnichannel.integrations')
            .where({ id: integration.id })
            .update({
                integration_data: JSON.stringify(data),
            });

        if (isKnexTransaction(query)) {
            await updateToken();
        } else {
            await withDbRetry(updateToken);
        }

        this.integration = integration;
        return integration;
    }
}

module.exports = WappinService;
