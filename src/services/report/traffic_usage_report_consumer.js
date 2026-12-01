const got = require('got').default || require('got');
const {
    assertPayload,
    resolveConsumeUrl,
    resolveBackdoorToken,
    parseHttpTimeoutMs,
} = require('./traffic_usage_report_payload');

/**
 * POST params ke Laravel `.../traffic-usage/build/consume` (sama seperti artisan consume).
 */
const consume = async (rawPayload) => {
    const payload = assertPayload(rawPayload);
    const url = resolveConsumeUrl(payload);
    const token = resolveBackdoorToken();
    const authHeader = payload?.callback?.auth_header || 'X-Backdoor-Token';
    const timeoutMs = parseHttpTimeoutMs();

    const startedAt = Date.now();
    console.log('[TrafficUsageReport] worker started', {
        job_id: payload.job_id,
        app_id: payload.app_id,
        month_key: payload.month_key,
        url,
    });

    try {
        const response = await got(url, {
            method: 'POST',
            headers: {
                [authHeader]: token,
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            json: { payload },
            responseType: 'json',
            timeout: { request: timeoutMs },
            throwHttpErrors: true,
        });

        const elapsedMs = Date.now() - startedAt;
        console.log('[TrafficUsageReport] worker finished', {
            job_id: payload.job_id,
            app_id: payload.app_id,
            elapsed_ms: elapsedMs,
            status: response.body?.data?.status ?? response.body?.status,
        });

        return response.body;
    } catch (error) {
        const statusCode = error.response?.statusCode;
        const body = error.response?.body;
        console.error('[TrafficUsageReport] worker failed', {
            job_id: payload.job_id,
            app_id: payload.app_id,
            http_status: statusCode,
            message: error.message,
            body: typeof body === 'string' ? body.slice(0, 500) : body,
        });
        throw error;
    }
};

module.exports = {
    consume,
};