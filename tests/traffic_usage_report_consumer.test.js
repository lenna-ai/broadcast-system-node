const {
    assertPayload,
    resolveConsumeUrl,
    MODULE,
    REPORT_TYPE,
} = require('../src/services/report/traffic_usage_report_payload');

describe('traffic_usage_report_consumer', () => {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = { ...originalEnv };
        process.env.OMNI_API_BASE_URL = 'https://v3.example.com/app/public';
    });

    afterAll(() => {
        process.env = originalEnv;
    });

    test('assertPayload accepts valid job', () => {
        const payload = {
            module: MODULE,
            report: REPORT_TYPE,
            app_id: 1,
            date_start: '2025-01-01',
            date_end: '2025-01-31',
            job_id: 'uuid',
        };
        expect(assertPayload(payload)).toEqual(payload);
    });

    test('assertPayload rejects wrong module', () => {
        expect(() => assertPayload({
            module: 'broadcast',
            report: REPORT_TYPE,
            app_id: 1,
            date_start: '2025-01-01',
            date_end: '2025-01-31',
        })).toThrow('Invalid queue module');
    });

    test('resolveConsumeUrl uses callback.path from Laravel payload', () => {
        const url = resolveConsumeUrl({
            callback: { path: 'api/abc123/reporting/traffic-usage/build/consume' },
        });
        expect(url).toBe(
            'https://v3.example.com/app/public/api/abc123/reporting/traffic-usage/build/consume'
        );
    });

    test('resolveConsumeUrl falls back to global consume path', () => {
        const url = resolveConsumeUrl({});
        expect(url).toBe(
            'https://v3.example.com/app/public/api/reporting/traffic-usage/build/consume'
        );
    });

    test('resolveConsumeUrl fixes numeric app id in callback path', () => {
        const url = resolveConsumeUrl({
            app_id_hash: 'kV9mP2',
            callback: { path: 'api/513/reporting/traffic-usage/build/consume' },
        });
        expect(url).toBe(
            'https://v3.example.com/app/public/api/kV9mP2/reporting/traffic-usage/build/consume'
        );
    });

    test('resolveConsumeUrl uses global path when path has integer and no hash', () => {
        const url = resolveConsumeUrl({
            callback: { path: 'api/513/reporting/traffic-usage/build/consume' },
        });
        expect(url).toBe(
            'https://v3.example.com/app/public/api/reporting/traffic-usage/build/consume'
        );
    });
});