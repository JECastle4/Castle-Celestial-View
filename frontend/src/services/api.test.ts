import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AstronomyApiClient, ApiError } from '@/services/api';
import type { BatchEarthObservationsResponse } from '@/types/api.types';

describe('AstronomyApiClient', () => {
  let client: AstronomyApiClient;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    client = new AstronomyApiClient();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('getVisibilityMap', () => {
    it('requests the event map with revision and locale, and returns the body', async () => {
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ map_status: 'ready' }) });
      const result = await client.getVisibilityMap('solar-2024-04-08', { revision: 'r1' });
      expect(result).toEqual({ map_status: 'ready' });
      const url = fetchMock.mock.calls[0][0] as string;
      expect(url).toContain('/solar-2024-04-08/visibility-map?');
      expect(url).toContain('revision=r1');
      expect(url).toContain('lang=');
    });

    it('omits revision when not given and surfaces API errors', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false, status: 409, statusText: 'Conflict', text: async () => '{"detail":{"code":"event_revision_unavailable"}}',
      });
      await expect(client.getVisibilityMap('solar-2024-04-08')).rejects.toMatchObject({ status: 409 });
      expect(fetchMock.mock.calls[0][0] as string).not.toContain('revision=');
    });
  });

  describe('getBatchEarthObservations', () => {
    it('should successfully fetch batch observations', async () => {
      const mockResponse: BatchEarthObservationsResponse = {
        frames: [
          {
            datetime: '2026-02-02T00:00:00Z',
            sun: { altitude: 15.5, azimuth: 120.0, is_visible: true, ra_degrees: 240.0, dec_degrees: -15.0 },
            moon: { altitude: 45.2, azimuth: 230.5, is_visible: true, ra_degrees: 100.0, dec_degrees: 20.0 },
            moon_phase: { illumination: 0.75, phase_angle: 90.0, phase_name: 'Waxing Gibbous' },
          },
        ],
        metadata: {
          location: { latitude: 51.5, longitude: -0.1, elevation: 0 },
          frame_count: 1,
          start_datetime: '2026-02-02T00:00:00Z',
          end_datetime: '2026-02-02T01:00:00Z',
          time_span_hours: 1.0,
        },
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const params = {
        latitude: 51.5,
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
      };

      const result = await client.getBatchEarthObservations(params);

      expect(result).toEqual(mockResponse);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/batch-earth-observations'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(params),
        })
      );
    });

    it('should handle API errors with status codes', async () => {
      const createErrorResponse = () => ({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        text: vi.fn().mockResolvedValue('Invalid parameters'),
      } as any);
      
      // Mock twice because we make two separate calls in the expects
      fetchMock.mockResolvedValueOnce(createErrorResponse());
      fetchMock.mockResolvedValueOnce(createErrorResponse());

      const params = {
        latitude: 91.0, // Invalid latitude
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
      };

      await expect(client.getBatchEarthObservations(params)).rejects.toThrow(ApiError);
      await expect(client.getBatchEarthObservations(params)).rejects.toThrow('Invalid parameters');
    });

    it('should handle network errors', async () => {
      fetchMock.mockRejectedValueOnce(new Error('Network failure'));

      const params = {
        latitude: 51.5,
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
      };

      await expect(client.getBatchEarthObservations(params)).rejects.toThrow('Network error');
    });

    it('should handle request timeout', async () => {
      // Create a client with a shorter timeout for testing
      const shortTimeoutClient = new AstronomyApiClient();
      (shortTimeoutClient as any).timeout = 100; // 100ms timeout

      // Mock fetch to properly handle abort signal
      fetchMock.mockImplementationOnce((_url: string, options: any) => {
        return new Promise((_resolve, reject) => {
          const signal = options?.signal as AbortSignal;
          if (signal) {
            // Listen for the abort event from the timeout
            signal.addEventListener('abort', () => {
              const error = new Error('The operation was aborted');
              error.name = 'AbortError';
              reject(error);
            });
          }
          // Never resolve to simulate a long-running request
        });
      });

      const params = {
        latitude: 51.5,
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
      };

      await expect(shortTimeoutClient.getBatchEarthObservations(params)).rejects.toThrow('Request timeout');
    });

    it('should include optional elevation parameter when provided', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ frames: [], metadata: {} }),
      });

      const params = {
        latitude: 51.5,
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
        elevation: 100.5,
      };

      await client.getBatchEarthObservations(params);

      expect(fetchMock).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          body: JSON.stringify(params),
        })
      );
    });

    it('should handle unknown error types', async () => {
      // Edge case: mock fetch to reject with a non-Error object
      // This tests the fallback error handler
      fetchMock.mockRejectedValueOnce('string error');

      const params = {
        latitude: 51.5,
        longitude: -0.1,
        start_date: '2026-02-02',
        start_time: '00:00:00',
        end_date: '2026-02-02',
        end_time: '01:00:00',
        frame_count: 1,
      };

      await expect(client.getBatchEarthObservations(params)).rejects.toThrow('Unknown error occurred');
    });
  });

  describe('getAstronomicalEvents', () => {
    it('should successfully fetch astronomical events', async () => {
      const mockResponse = {
        events: [],
        pagination: { page: 1, page_size: 10, total_events: 0, total_pages: 0 },
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const params = { start_date: '2026-01-01', end_date: '2026-12-31' };
      const result = await client.getAstronomicalEvents(params);

      expect(result).toEqual(mockResponse);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/astronomical-events'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(params),
        })
      );
    });

    it('should propagate ApiError on failure', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 422,
        statusText: 'Unprocessable Entity',
        text: vi.fn().mockResolvedValue('Invalid date range'),
      } as any);

      await expect(
        client.getAstronomicalEvents({ start_date: '2026-12-31', end_date: '2026-01-01' })
      ).rejects.toThrow(ApiError);
    });
  });

  describe('getContactTimesForEvent', () => {
    it('does not fetch for a pre-aborted external signal', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(client.getContactTimesForEvent('2025-09-07', true, controller.signal))
        .rejects.toMatchObject({ name: 'AbortError' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('combines external cancellation with its own controller and cleans up', async () => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
      let requestSignal!: AbortSignal;
      fetchMock.mockImplementationOnce((_url, options) => {
        requestSignal = options.signal;
        return new Promise((_resolve, reject) => {
          requestSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      });
      const request = client.getContactTimesForEvent('2025-09-07', true, controller.signal);
      const assertion = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      expect(requestSignal).not.toBe(controller.signal);
      controller.abort();
      await assertion;
      expect(requestSignal.aborted).toBe(true);
      expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['json', 'text'] as const)('keeps the timeout active while reading %s', async (method) => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
      fetchMock.mockImplementationOnce((_url, options) => Promise.resolve({
        ok: method === 'json',
        [method]: () => new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
      }));
      const request = client.getContactTimesForEvent('2025-09-07', true, controller.signal);
      const assertion = expect(request).rejects.toThrow('Request timeout');
      await vi.advanceTimersByTimeAsync(240000);
      await assertion;
      expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['json', 'text'] as const)('supports external cancellation while reading %s', async (method) => {
      const controller = new AbortController();
      fetchMock.mockImplementationOnce((_url, options) => Promise.resolve({
        ok: method === 'json',
        [method]: () => new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
      }));
      const request = client.getContactTimesForEvent('2025-09-07', true, controller.signal);
      const assertion = expect(request).rejects.toMatchObject({ name: 'AbortError' });
      await Promise.resolve();
      controller.abort();
      await assertion;
    });

    it.each([true, false])('cleans up timers and external listeners on settlement (success: %s)', async (ok) => {
      vi.useFakeTimers();
      const controller = new AbortController();
      const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
      fetchMock.mockResolvedValueOnce({
        ok, status: 503, statusText: 'Unavailable',
        json: async () => ({ contact_times: null }),
        text: async () => 'Unavailable',
      });
      const request = client.getContactTimesForEvent('2025-09-07', true, controller.signal);
      if (ok) await expect(request).resolves.toEqual({ contact_times: null });
      else await expect(request).rejects.toMatchObject({ status: 503 });
      expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
      expect(vi.getTimerCount()).toBe(0);
      controller.abort();
    });

    it('should successfully fetch contact times for lunar eclipse', async () => {
      const mockResponse = {
        contact_times: {
          p1: '2025-09-07 15:29:50.911',
          u1: '2025-09-07 16:26:57.000',
          u2: '2025-09-07 17:30:41.000',
          u3: '2025-09-07 18:52:43.000',
          u4: '2025-09-07 19:56:27.000',
          p4: '2025-09-07 20:53:34.000',
        },
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.getContactTimesForEvent('2025-09-07 18:11:42.600', true);

      expect(result).toEqual(mockResponse);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/astronomical-events/contact-times'),
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({ event_date: '2025-09-07 18:11:42.600', is_lunar: true }),
        })
      );
    });

    it('should successfully fetch contact times for solar eclipse', async () => {
      const mockResponse = {
        contact_times: {
          eclipse_begins: '2026-02-17 10:00:00.000',
          central_phase_begins: '2026-02-17 11:00:00.000',
          central_phase_ends: '2026-02-17 13:00:00.000',
          eclipse_ends: '2026-02-17 14:00:00.000',
        },
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.getContactTimesForEvent('2026-02-17 12:12:00.000', false);

      expect(result).toEqual(mockResponse);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/astronomical-events/contact-times'),
        expect.objectContaining({
          body: JSON.stringify({ event_date: '2026-02-17 12:12:00.000', is_lunar: false }),
        })
      );
    });

    it('allows the backend maximum adaptive timeout for contact times', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ contact_times: null }),
      });
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');

      await client.getContactTimesForEvent('2026-02-17 12:12:00.000', false);

      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 240000);
    });

    it('should handle null contact times', async () => {
      const mockResponse = { contact_times: null };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: async () => mockResponse,
      });

      const result = await client.getContactTimesForEvent('2026-02-17 12:12:00.000', false);

      expect(result).toEqual(mockResponse);
    });

    it('should propagate ApiError on failure', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        text: vi.fn().mockResolvedValue('Failed to fetch contact times'),
      } as any);

      await expect(
        client.getContactTimesForEvent('2026-02-17 12:12:00.000', false)
      ).rejects.toThrow(ApiError);
    });

    it('should handle network error when fetching contact times', async () => {
      fetchMock.mockRejectedValueOnce(new Error('Network timeout'));

      await expect(
        client.getContactTimesForEvent('2026-02-17 12:12:00.000', false)
      ).rejects.toThrow('Network timeout');
    });
  });


  describe('ApiError', () => {
    it('should create error with correct properties', () => {
      const error = new ApiError(404, 'Not Found', 'Resource not found');

      expect(error).toBeInstanceOf(Error);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(404);
      expect(error.statusText).toBe('Not Found');
      expect(error.message).toBe('Resource not found');
      expect(error.name).toBe('ApiError');
    });
  });
});
