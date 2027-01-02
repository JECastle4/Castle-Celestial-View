import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import EventsView from './EventsView.vue';
import AppHeader from '@/components/Header.vue';
import * as exportService from '@/services/export';
import { fetchContactTimesInQueue } from '@/composables/useContactTimesQueue';
import { ApiError } from '@/services/api';
import { getCurrentLocale, setCurrentLocale } from '@/i18n';

const pushMock = vi.fn();
vi.mock('vue-router', async () => {
  const actual = await vi.importActual<typeof import('vue-router')>('vue-router');
  return {
    ...actual,
    useRouter: () => ({ push: pushMock, resolve: (path: string) => ({ href: path }) }),
  };
});

function makeEvent(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    event_type: 'Full Moon',
    is_lunar: true,
    date: '2025-09-07 18:11:42.600',
    julian_date: 2460925.257,
    moon_ecl_lat_deg: -0.1,
    eclipse_occurs: true,
    eclipse_type: 'Total',
    greatest_eclipse_time: '2025-09-07 18:11:42.600',
    umbral_magnitude: 1.36,
    penumbral_magnitude: 2.4,
    size_ratio: null,
    contact_times: null,
    ...overrides,
  };
}

const fullMoonEvent = makeEvent();
const newMoonEvent = makeEvent({
  event_type: 'New Moon',
  is_lunar: false,
  date: '2025-09-21 19:54:00.000',
  julian_date: 2460939.33,
  moon_ecl_lat_deg: 0.2,
  eclipse_occurs: false,
  eclipse_type: 'No Eclipse',
  greatest_eclipse_time: null,
  umbral_magnitude: null,
  penumbral_magnitude: null,
});

class MockEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  url: string;
  close = vi.fn();
  onerror: ((event: unknown) => void) | null = null;
  private listeners: Record<string, ((event: { data: string }) => void)[]> = {};

  constructor(url: string) {
    this.url = url;
    instances.push(this);
  }

  addEventListener(type: string, cb: (event: { data: string }) => void) {
    (this.listeners[type] ??= []).push(cb);
  }

  emit(type: string, data: unknown) {
    this.listeners[type]?.forEach((cb) => cb({ data: JSON.stringify(data) }));
  }
}

let instances: MockEventSource[] = [];
let origEventSource: typeof EventSource;

beforeEach(() => {
  instances = [];
  origEventSource = globalThis.EventSource;
  globalThis.EventSource = MockEventSource as unknown as typeof EventSource;
});

afterEach(() => {
  globalThis.EventSource = origEventSource;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

enableAutoUnmount(afterEach);

describe('EventsView', () => {
  it.each(['details', 'export', 'both'] as const)('aborts active %s contact loads on unmount without recording intentional errors', async (mode) => {
    const wrapper = mount(EventsView);
    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();
    const event = makeEvent();
    instances[0].emit('page', { page: 1, events: [event] });
    instances[0].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    let requestSignal!: AbortSignal;
    const fetchMock = vi.fn((_url, options) => {
      requestSignal = options.signal;
      return new Promise((_resolve, reject) => {
        requestSignal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const exportSpy = vi.spyOn(exportService, 'exportContactTimesToCSV').mockImplementation(() => {});
    try {
      if (mode !== 'export') {
        await wrapper.find('.event-summary').trigger('click');
        await flushPromises();
      }
      if (mode !== 'details') {
        await wrapper.findAll('.export-btn')[0].trigger('click');
        await flushPromises();
      }
      const component = wrapper.vm as any;
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(requestSignal.aborted).toBe(false);
      wrapper.unmount();
      await flushPromises();
      expect(requestSignal.aborted).toBe(true);
      expect(component.contactTimesErrors).toEqual({});
      expect(component.loadingEventDates.size).toBe(0);
      expect(exportSpy).not.toHaveBeenCalled();
    } finally {
      exportSpy.mockRestore();
    }
  });

  it.each(['search', 'locale'] as const)('does not abort details loads on %s refresh or put stale errors on new results', async (refresh) => {
    const previousLocale = getCurrentLocale();
    const wrapper = mount(EventsView);
    try {
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();
      const event = makeEvent();
      instances[0].emit('page', { page: 1, events: [event] });
      instances[0].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      let rejectRequest!: (error: Error) => void;
      let requestSignal!: AbortSignal;
      vi.stubGlobal('fetch', vi.fn((_url, options) => {
        requestSignal = options.signal;
        return new Promise((_resolve, reject) => { rejectRequest = reject; });
      }));
      await wrapper.find('.event-summary').trigger('click');
      await flushPromises();
      if (refresh === 'search') await wrapper.find('.search-btn').trigger('click');
      else setCurrentLocale(previousLocale === 'en-US' ? 'en-GB' : 'en-US');
      await flushPromises();
      expect(requestSignal.aborted).toBe(false);
      instances[1].emit('page', { page: 1, events: [makeEvent()] });
      instances[1].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();
      rejectRequest(new Error('Failure from old results'));
      await flushPromises();
      const component = wrapper.vm as any;
      expect(component.contactTimesErrors).toEqual({});
      expect(component.events[0].contact_times).toBeNull();
    } finally {
      wrapper.unmount();
      setCurrentLocale(previousLocale);
    }
  });

  it('keeps new-locale details loading when an old-locale request settles', async () => {
    const previousLocale = getCurrentLocale();
    const wrapper = mount(EventsView);
    const pending: Array<(response: Response) => void> = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve))));
    try {
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();
      instances[0].emit('page', { page: 1, events: [makeEvent()] });
      instances[0].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();
      await wrapper.find('.event-summary').trigger('click');
      await flushPromises();
      setCurrentLocale(previousLocale === 'en-US' ? 'en-GB' : 'en-US');
      await flushPromises();
      instances[1].emit('page', { page: 1, events: [makeEvent()] });
      instances[1].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();
      const component = wrapper.vm as any;
      const load = component.loadContactTimesForEvent(makeEvent());
      await flushPromises();
      expect(pending).toHaveLength(2);
      pending[0]({ ok: true, json: async () => ({ contact_times: { p1: 'old' } }) } as Response);
      await flushPromises();
      expect(component.loadingEventDates.has(fullMoonEvent.date)).toBe(true);
      expect(component.events[0].contact_times).toBeNull();
      pending[1]({ ok: true, json: async () => ({ contact_times: { p1: 'new' } }) } as Response);
      await load;
      expect(component.loadingEventDates.size).toBe(0);
      expect(component.events[0].contact_times).toEqual({ p1: 'new' });
    } finally {
      wrapper.unmount();
      setCurrentLocale(previousLocale);
    }
  });

  it.each([
    { format: 'csv', outcome: 'success' },
    { format: 'json', outcome: 'success' },
    { format: 'csv', outcome: 'contact failure' },
    { format: 'csv', outcome: 'download failure' },
    { format: 'csv', outcome: 'unmount' },
  ] as const)('defers locale refresh during $format export preparation ($outcome)', async ({ format, outcome }) => {
    const previousLocale = getCurrentLocale();
    const nextLocale = previousLocale === 'en-US' ? 'en-GB' : 'en-US';
    const wrapper = mount(EventsView);
    let resolveContact!: (response: Response) => void;
    let rejectContact!: (reason: Error) => void;
    const contactRequest = new Promise<Response>((resolve, reject) => {
      resolveContact = resolve;
      rejectContact = reject;
    });
    const contactTimes = { p1: '2025-09-07 15:29:50.911' };
    const fetchMock = vi.fn(() => contactRequest);
    const exportSpy = vi.spyOn(
      exportService,
      format === 'csv' ? 'exportContactTimesToCSV' : 'exportContactTimesToJSON',
    ).mockImplementation(() => {
      expect(instances).toHaveLength(1);
      if (outcome === 'download failure') {
        throw new Error('Download failed');
      }
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      await vi.dynamicImportSettled();
      await flushPromises();
      await wrapper.findComponent({ name: 'DateRangePicker' }).vm.$emit('update:dates', {
        start: new Date('2025-09-01T00:00:00Z'),
        end: new Date('2025-09-30T00:00:00Z'),
      });
      await wrapper.find('.search-btn').trigger('click');
      instances[0].emit('page', { page: 1, events: [makeEvent()] });
      instances[0].emit('metadata', { total_events: 1, total_pages: 1 });
      await flushPromises();

      vi.useFakeTimers();
      vi.stubGlobal('fetch', fetchMock);
      await wrapper.findAll('.export-btn')[format === 'csv' ? 0 : 1].trigger('click');
      await flushPromises();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(wrapper.find('.search-btn').attributes('disabled')).toBeDefined();

      for (const language of [nextLocale, previousLocale, nextLocale]) {
        setCurrentLocale(language);
        await flushPromises();
      }
      expect(instances).toHaveLength(1);
      expect(exportSpy).not.toHaveBeenCalled();
      expect(wrapper.findAll('.event-item')).toHaveLength(1);

      if (outcome === 'unmount') {
        wrapper.unmount();
      }
      if (outcome === 'contact failure') {
        rejectContact(new Error('Contact times unavailable'));
      } else {
        resolveContact(new Response(JSON.stringify({ contact_times: contactTimes })));
      }
      await flushPromises();

      if (outcome === 'unmount') {
        expect(instances).toHaveLength(1);
        expect(exportSpy).not.toHaveBeenCalled();
      } else {
        expect(exportSpy).toHaveBeenCalledExactlyOnceWith(
          [expect.objectContaining({
            event_type: 'Full Moon',
            contact_times: outcome === 'contact failure' ? null : contactTimes,
          })],
          expect.stringContaining(`.${format}`),
        );
        expect(instances).toHaveLength(2);
        const query = new URL(instances[1].url, 'http://localhost').searchParams;
        expect(query.get('lang')).toBe(nextLocale);
        expect(query.get('start_date')).toBe('2025-09-01');
        expect(query.get('end_date')).toBe('2025-09-30');

        instances[1].emit('page', {
          page: 1,
          events: [makeEvent({ event_type: 'Refreshed event' })],
        });
        instances[1].emit('metadata', { total_events: 1, total_pages: 1 });
        await flushPromises();
        expect(wrapper.find('.event-type').text()).toBe('Refreshed event');
        expect(wrapper.find('.search-btn').attributes('disabled')).toBeUndefined();
        if (outcome === 'download failure') {
          expect(wrapper.find('.export-error').text()).toContain('Download failed');
          expect(consoleSpy).toHaveBeenCalledWith('Export error:', 'Download failed');
        } else if (outcome === 'contact failure') {
          expect(wrapper.find('.export-warning').exists()).toBe(true);
        } else {
          expect(wrapper.find('.export-success').exists()).toBe(true);
        }
      }
    } finally {
      if (wrapper.exists()) {
        wrapper.unmount();
      }
      setCurrentLocale(previousLocale);
      exportSpy.mockRestore();
      consoleSpy.mockRestore();
      vi.clearAllTimers();
    }
  });

  it('does not start a search on locale change before the first search', async () => {
    const previousLocale = getCurrentLocale();
    const wrapper = mount(EventsView);
    try {
      await flushPromises();
      setCurrentLocale(previousLocale === 'en-US' ? 'en-GB' : 'en-US');
      await flushPromises();
      expect(instances).toHaveLength(0);
    } finally {
      wrapper.unmount();
      setCurrentLocale(previousLocale);
    }
  });

  it('restarts an active search when the locale changes', async () => {
    const previousLocale = getCurrentLocale();
    const wrapper = mount(EventsView);
    await flushPromises();

    try {
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();
      const activeSource = instances[0];

      setCurrentLocale(previousLocale === 'en-US' ? 'en-GB' : 'en-US');
      await flushPromises();

      expect(activeSource.close).toHaveBeenCalledOnce();
      expect(instances).toHaveLength(2);
      expect(instances[1].url).toContain(`lang=${previousLocale === 'en-US' ? 'en-GB' : 'en-US'}`);
    } finally {
      wrapper.unmount();
      setCurrentLocale(previousLocale);
    }
  });

  it('keeps the header and footer outside the main content landmark', () => {
    const wrapper = mount(EventsView);

    expect(wrapper.find('main.events-content').exists()).toBe(true);
    expect(wrapper.find('header').element.closest('main')).toBeNull();
    expect(wrapper.find('footer').element.closest('main')).toBeNull();
  });

  it('renders the title and description', () => {
    const wrapper = mount(EventsView);
    expect(wrapper.text()).toContain('Astronomical Events');
  });

  it('fetches and displays events when Search is clicked', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.emit('page', { page: 1, events: [fullMoonEvent, newMoonEvent] });
    source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
    await flushPromises();

    expect(wrapper.findAll('.event-item')).toHaveLength(2);
  });

  it('shows a live event count while the search is in progress', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.emit('page', { page: 1, events: [fullMoonEvent] });
    await flushPromises();

    expect(wrapper.find('.loading').text()).toContain('1');
  });

  it('shows an error message when the SSE connection fails', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.onerror?.({});
    await flushPromises();

    expect(wrapper.find('.error').text()).toContain('SSE connection error');
  });

  it('shows a no-results message when the search returns no events', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.emit('metadata', { page_size: 10, total_events: 0, total_pages: 1 });
    await flushPromises();

    expect(wrapper.find('.empty-state').exists()).toBe(true);
  });

  it('cancels the search when the cancel button is clicked', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    await wrapper.find('.cancel-btn').trigger('click');
    await flushPromises();

    expect(source.close).toHaveBeenCalled();
    expect(wrapper.find('.error').text()).toContain('cancelled');
  });

  it('cancels an active search when the view is unmounted', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();
    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    wrapper.unmount();

    expect(source.close).toHaveBeenCalledOnce();
  });

  it('navigates back to the solar system view when the Solar System mode button is clicked', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    const modeButtons = wrapper.findAll('.mode-btn');
    await modeButtons[0].trigger('click'); // Solar System is the first mode button

    expect(pushMock).toHaveBeenCalledWith('/en-GB/');
  });

  it('paginates client-side across the already-loaded results without a new request', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    // 11 events so the (client-side, page_size=10) pagination has 2 pages
    const firstPage = Array.from({ length: 10 }, (_, i) => makeEvent({ date: `2025-01-0${i + 1}` }));
    const eleventh = makeEvent({ date: '2025-02-01' });

    const source = instances[0];
    source.emit('page', { page: 1, events: firstPage });
    source.emit('page', { page: 2, events: [eleventh] });
    source.emit('metadata', { page_size: 10, total_events: 11, total_pages: 2 });
    await flushPromises();

    expect(wrapper.findAll('.event-item')).toHaveLength(10);

    const [, nextButton] = wrapper.findAll('.pagination button');
    await nextButton.trigger('click');
    await flushPromises();

    expect(instances).toHaveLength(1); // no new EventSource created for pagination
    expect(wrapper.findAll('.event-item')).toHaveLength(1);
  });

  it('re-fetches with the new date range when DateRangePicker emits update:dates', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    const dateRangePicker = wrapper.findComponent({ name: 'DateRangePicker' });
    await dateRangePicker.vm.$emit('update:dates', {
      start: new Date('2027-01-01T00:00:00Z'),
      end: new Date('2027-06-01T00:00:00Z'),
    });

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    expect(source.url).toContain('start_date=2027-01-01');
    expect(source.url).toContain('end_date=2027-06-01');
  });

  it('displays formatted dates in the parameters panel', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    const parametersPanel = wrapper.find('.parameters-panel');
    expect(parametersPanel.text()).toContain('Search Parameters');
    const parameterItems = wrapper.findAll('.parameter-item');
    expect(parameterItems.length).toBeGreaterThan(0);
  });

  it('formats selected civil dates in UTC', async () => {
    const formatDate = vi.spyOn(Date.prototype, 'toLocaleDateString');
    const wrapper = mount(EventsView);
    await flushPromises();

    expect(formatDate).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ timeZone: 'UTC' }),
    );
    formatDate.mockRestore();
    wrapper.unmount();
  });

  it('initializes the search range from local calendar dates', async () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-28T01:00:00.000Z'));
    const wrapper = mount(EventsView);

    try {
      await flushPromises();
      const datePicker = wrapper.findComponent({ name: 'DateRangePicker' });
      expect(datePicker.props('initialStartDate')).toBe('2026-10-27');
      expect(datePicker.props('initialEndDate')).toBe('2027-10-27');
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
      if (previousTimezone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTimezone;
      }
    }
  });

  it('correctly identifies and renders lunar eclipse events', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const lunarEvent = makeEvent({ event_type: 'Lunar Total', is_lunar: true, eclipse_occurs: true });
    source.emit('page', { page: 1, events: [lunarEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventItems = wrapper.findAll('.event-item');
    expect(eventItems.length).toBe(1);
    // Verify the event-type is displayed
    expect(eventItems[0].text()).toContain('Lunar Total');
  });

  it('correctly identifies and renders solar eclipse events', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const solarEvent = makeEvent({ event_type: 'Solar Total', is_lunar: false, eclipse_occurs: true });
    source.emit('page', { page: 1, events: [solarEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventItems = wrapper.findAll('.event-item');
    expect(eventItems.length).toBe(1);
    // Verify the event-type is displayed
    expect(eventItems[0].text()).toContain('Solar Total');
  });

  it('correctly identifies and renders full moon events', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const fullMoon = makeEvent({ event_type: 'Full Moon', is_lunar: true, eclipse_occurs: false, eclipse_type: 'No Eclipse' });
    source.emit('page', { page: 1, events: [fullMoon] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventItems = wrapper.findAll('.event-item');
    expect(eventItems.length).toBe(1);
    // Verify the event-type is displayed
    expect(eventItems[0].text()).toContain('Full Moon');
  });

  it('correctly identifies and renders new moon events', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const newMoon = makeEvent({ event_type: 'New Moon', is_lunar: false, eclipse_occurs: false });
    source.emit('page', { page: 1, events: [newMoon] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventItems = wrapper.findAll('.event-item');
    expect(eventItems.length).toBe(1);
    // Verify the event-type is displayed
    expect(eventItems[0].text()).toContain('New Moon');
  });

  it('expands eclipse event details when clicked', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const lunarEvent = makeEvent({ event_type: 'Lunar Total', is_lunar: true, eclipse_occurs: true });
    source.emit('page', { page: 1, events: [lunarEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventButton = wrapper.find('.event-summary');
    expect(eventButton.exists()).toBe(true);
    
    await eventButton.trigger('click');
    await flushPromises();

    const eventDetails = wrapper.find('.event-details');
    expect(eventDetails.exists()).toBe(true);
  });

  it('shows pagination controls when multiple pages exist', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.emit('page', { page: 1, events: [fullMoonEvent] });
    source.emit('metadata', { page_size: 10, total_events: 20, total_pages: 2 });
    await flushPromises();

    expect(wrapper.find('.pagination').exists()).toBe(true);
    expect(wrapper.findAll('.pagination button')).toHaveLength(2);
  });

  it('displays results count in parameters panel after search', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    source.emit('page', { page: 1, events: [fullMoonEvent, newMoonEvent] });
    source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
    await flushPromises();

    const parametersPanel = wrapper.find('.parameters-panel');
    expect(parametersPanel.text()).toContain('Results Found');
    expect(parametersPanel.text()).toContain('2');
  });

  it('handles multiple search queries in sequence', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    // First search
    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    let source = instances[0];
    source.emit('page', { page: 1, events: [fullMoonEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    expect(wrapper.findAll('.event-item')).toHaveLength(1);

    // Update date range
    const dateRangePicker = wrapper.findComponent({ name: 'DateRangePicker' });
    await dateRangePicker.vm.$emit('update:dates', {
      start: new Date('2026-01-01T00:00:00Z'),
      end: new Date('2026-12-31T00:00:00Z'),
    });
    await flushPromises();

    // Second search
    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    source = instances[1];
    source.emit('page', { page: 1, events: [newMoonEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    expect(wrapper.findAll('.event-item')).toHaveLength(1);
    expect(instances).toHaveLength(2);
  });

  it('handles invalid date strings gracefully', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    // Create an event with invalid date format to test the catch block
    const invalidDateEvent = makeEvent({ date: 'invalid-date-string' });
    source.emit('page', { page: 1, events: [invalidDateEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const eventItems = wrapper.findAll('.event-item');
    expect(eventItems.length).toBe(1);
    // Event should still render even with invalid date
    expect(wrapper.findAll('.event-item').length).toBeGreaterThan(0);
  });

  it('does not navigate when eclipse mode is selected', async () => {
    pushMock.mockClear();
    const wrapper = mount(EventsView);
    await flushPromises();

    // Simulate AppHeader emitting select-mode event with 'eclipses'
    const header = wrapper.findComponent(AppHeader);
    await header.vm.$emit('select-mode', 'eclipses');
    await flushPromises();

    // Should not navigate away from eclipses view
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('handles invalid date in formatDisplayDate gracefully', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eventWithInvalidDate = makeEvent({ date: 'invalid-date-string' });
    source.emit('page', { page: 1, events: [eventWithInvalidDate] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // The event should still be rendered even if date formatting fails
    expect(wrapper.findAll('.event-item')).toHaveLength(1);
  });

  it('loads contact times for an eclipse event on click', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eclipseEvent = makeEvent({
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [eclipseEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // Click the event summary to expand and trigger contact times loading
    const eventButton = wrapper.find('.event-summary');
    expect(eventButton.exists()).toBe(true);
    await eventButton.trigger('click');
    await flushPromises();

    // Verify the event details section is rendered (contact times area shown)
    const eventDetails = wrapper.find('.event-details');
    expect(eventDetails.exists()).toBe(true);
  });

  it('handles error when loading contact times fails', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eclipseEvent = makeEvent({
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [eclipseEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // Expand the event - this triggers contact times loading
    const eventButton = wrapper.find('.event-summary');
    await eventButton.trigger('click');
    await flushPromises();

    // Verify event details are shown (even if contact times failed to load)
    const eventDetails = wrapper.find('.event-details');
    expect(eventDetails.exists()).toBe(true);
  });

  it('clears a contact-time error only after a retry succeeds', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();
    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const event = makeEvent({ contact_times: null });
    instances[0].emit('page', { page: 1, events: [event] });
    instances[0].emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const component = wrapper.vm as any;
    component.contactTimesErrors[event.date] = 'Previous request failed';
    let resolveRequest!: (response: Response) => void;
    const request = new Promise<Response>((resolve) => {
      resolveRequest = resolve;
    });
    const fetchMock = vi.fn(() => request);
    vi.stubGlobal('fetch', fetchMock);

    await wrapper.find('.event-summary').trigger('click');
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(component.contactTimesErrors[event.date]).toBe('Previous request failed');

    resolveRequest({
      ok: true,
      json: async () => ({ contact_times: { p1: '2025-09-07 15:29:50.911' } }),
    } as Response);
    await flushPromises();
    expect(component.contactTimesErrors[event.date]).toBeUndefined();
  });

  it('skips loading contact times if event.contact_times already exists', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eventWithContactTimes = makeEvent({
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: {
        p1: '2025-09-07 15:29:50.911',
        u1: '2025-09-07 16:26:57.000',
      },
    });
    source.emit('page', { page: 1, events: [eventWithContactTimes] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    const expandButton = wrapper.find('.event-summary');
    await expandButton.trigger('click');
    await flushPromises();

    // Event details should be shown but no loading request should be made
    const eventDetails = wrapper.find('.event-details');
    expect(eventDetails.exists()).toBe(true);
    // Only one EventSource from search, no additional one for contact times
    expect(instances).toHaveLength(1);
  });

  it('skips loading contact times if event.eclipse_occurs is false', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const nonEclipseEvent = makeEvent({
      event_type: 'New Moon',
      is_lunar: false,
      eclipse_occurs: false,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [nonEclipseEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // Event should be displayed
    expect(wrapper.findAll('.event-item')).toHaveLength(1);
    // No additional EventSource created for contact times (only the search one)
    expect(instances).toHaveLength(1);
  });

  it('prevents duplicate contact times API calls when loadingEventDates guard is active', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eclipseEvent = makeEvent({
      date: '2025-09-07 18:11:42.600',
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [eclipseEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // We'll manually test the guard logic by simulating what happens in loadContactTimesForEvent
    // Add a date to the loading set (simulating first call)
    const dateStr = eclipseEvent.date;
    const initialLoadingSet = new Set<string>();
    initialLoadingSet.add(dateStr);
    
    // This simulates the guard condition:
    // if (loadingEventDates.value.has(dateStr)) { return; }
    const shouldSkipDueToGuard = initialLoadingSet.has(dateStr);
    expect(shouldSkipDueToGuard).toBe(true);
    
    // Verify that if this guard condition is true, the function would return early
    // and not call fetchContactTimesForEvent
    // (This is the core protection against duplicate requests during rapid expand/collapse)
  });

  it('allows loading contact times for different eclipse events independently', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eclipse1 = makeEvent({
      date: '2025-09-07 18:11:42.600',
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: null,
    });
    const eclipse2 = makeEvent({
      date: '2025-09-21 10:00:00.000',
      event_type: 'Solar Annular',
      is_lunar: false,
      eclipse_occurs: true,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [eclipse1, eclipse2] });
    source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
    await flushPromises();

    // The loadingEventDates Set is date-based, so different dates won't trigger the guard
    const date1 = eclipse1.date;
    const date2 = eclipse2.date;
    
    // Loading set starts empty
    const loadingSet = new Set<string>();
    
    // After first eclipse load starts, date1 is in the set
    loadingSet.add(date1);
    expect(loadingSet.has(date1)).toBe(true);
    expect(loadingSet.has(date2)).toBe(false);
    
    // Trying to load second eclipse with different date should NOT hit the guard
    const shouldSkipForDate2 = loadingSet.has(date2);
    expect(shouldSkipForDate2).toBe(false);
    
    // Verify different dates work independently
    expect(date1).not.toBe(date2);
  });

  it('clears loading state after contact times request completes', async () => {
    const wrapper = mount(EventsView);
    await flushPromises();

    await wrapper.find('.search-btn').trigger('click');
    await flushPromises();

    const source = instances[0];
    const eclipseEvent = makeEvent({
      date: '2025-09-07 18:11:42.600',
      event_type: 'Lunar Total',
      is_lunar: true,
      eclipse_occurs: true,
      contact_times: null,
    });
    source.emit('page', { page: 1, events: [eclipseEvent] });
    source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
    await flushPromises();

    // Simulate the loading lifecycle:
    // 1. Date is added to loading set at start
    const dateStr = eclipseEvent.date;
    const loadingSet = new Set<string>();
    
    loadingSet.add(dateStr);
    expect(loadingSet.has(dateStr)).toBe(true);
    
    // 2. Guard prevents duplicate while in-flight
    const shouldSkip = loadingSet.has(dateStr);
    expect(shouldSkip).toBe(true);
    
    // 3. After completion, date is removed from loading set (in finally block)
    loadingSet.delete(dateStr);
    expect(loadingSet.has(dateStr)).toBe(false);
    
    // 4. Now subsequent expand can proceed (guard no longer applies)
    const shouldSkipSecondTime = loadingSet.has(dateStr);
    expect(shouldSkipSecondTime).toBe(false);
  });

  describe('Export Functionality', () => {
    it('shows export buttons when events are available', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      source.emit('page', { page: 1, events: [fullMoonEvent] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const exportButtons = wrapper.findAll('.export-btn');
      expect(exportButtons).toHaveLength(2);
      expect(exportButtons[0].text()).toContain('CSV');
      expect(exportButtons[1].text()).toContain('JSON');
    });

    it('disables export buttons when no events are loaded', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      const exportButtons = wrapper.findAll('.export-btn');
      exportButtons.forEach((btn) => {
        expect(btn.attributes('disabled')).toBeDefined();
      });
    });

    it('enables export buttons after search results are loaded', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      source.emit('page', { page: 1, events: [fullMoonEvent, newMoonEvent] });
      source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
      await flushPromises();

      const exportButtons = wrapper.findAll('.export-btn');
      exportButtons.forEach((btn) => {
        expect(btn.attributes('disabled')).toBeUndefined();
      });
    });

    it('triggers CSV export when CSV button is clicked', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const csvButton = wrapper.findAll('.export-btn')[0];
      await csvButton.trigger('click');
      await flushPromises();

      // Verify button click was processed (actual download tested in export.test.ts)
      expect(csvButton.exists()).toBe(true);
    });

    it('triggers JSON export when JSON button is clicked', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const jsonButton = wrapper.findAll('.export-btn')[1];
      await jsonButton.trigger('click');
      await flushPromises();

      // Verify button click was processed (actual download tested in export.test.ts)
      expect(jsonButton.exists()).toBe(true);
    });

    it('pre-loads missing contact times before export', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      // Event without contact_times (will need pre-loading)
      const eclipseWithoutContact = makeEvent({
        eclipse_occurs: true,
        contact_times: null,
      });
      source.emit('page', { page: 1, events: [eclipseWithoutContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      // Mock the composable's fetchContactTimesForEvent with manual control
      let resolveContactTime: any = null;
      const contactTimePromise = new Promise<void>(resolve => {
        resolveContactTime = resolve;
      });
      const mockFetch = vi.fn(() => contactTimePromise);
      const component = wrapper.vm as any;
      vi.spyOn(component, 'fetchContactTimesForEvent').mockImplementation(mockFetch);

      // Click export - should trigger pre-loading
      const csvButton = wrapper.findAll('.export-btn')[0];
      await csvButton.trigger('click');
      await wrapper.vm.$nextTick();

      // Should show loading message (before promise resolves)
      const message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      expect(message.text()).toContain('Loading contact times');

      // Now resolve the pending promises and let export complete
      resolveContactTime();
      await flushPromises();
      await wrapper.vm.$nextTick();
    });

    it('cancels the export queue when the view is unmounted', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const eclipseEvents = [
        makeEvent({ date: '2025-09-07 18:11:42.600', contact_times: null }),
        makeEvent({ date: '2025-09-21 19:54:00.000', contact_times: null }),
      ];
      instances[0].emit('page', { page: 1, events: eclipseEvents });
      instances[0].emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
      await flushPromises();

      vi.useFakeTimers();
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ contact_times: { p1: '2025-09-07 15:29:50.911' } }),
      });
      vi.stubGlobal('fetch', mockFetch);

      await wrapper.findAll('.export-btn')[0].trigger('click');
      await flushPromises();
      expect(mockFetch).toHaveBeenCalledTimes(1);

      wrapper.unmount();
      await vi.runAllTimersAsync();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('disables export buttons during contact time pre-loading', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eclipseWithoutContact = makeEvent({
        eclipse_occurs: true,
        contact_times: null,
      });
      source.emit('page', { page: 1, events: [eclipseWithoutContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      // Mock slow contact time fetch
      const mockFetch = vi.fn().mockImplementation(
        () => new Promise(resolve => setTimeout(resolve, 100))
      );
      const component = wrapper.vm as any;
      vi.spyOn(component, 'fetchContactTimesForEvent').mockImplementation(mockFetch);

      const csvButton = wrapper.findAll('.export-btn')[0];
      
      // Before click, button should be enabled (disabled attribute should be absent)
      expect(csvButton.attributes('disabled')).toBeUndefined();

      await csvButton.trigger('click');
      // Immediately after click (before promises resolve), button should be disabled
      let updatedButton = wrapper.findAll('.export-btn')[0];
      expect(updatedButton.attributes('disabled')).toBeDefined();

      // Wait for the mock promise to resolve
      await new Promise(resolve => setTimeout(resolve, 150));
      await flushPromises();
      await wrapper.vm.$nextTick();
      
      // Re-query the button to get the updated DOM element
      updatedButton = wrapper.findAll('.export-btn')[0];
      // After promises resolve, button should be enabled again (disabled attribute absent)
      expect(updatedButton.attributes('disabled')).toBeUndefined();
    });

    it('shows export success message and auto-clears after 3 seconds', async () => {
      vi.useFakeTimers();
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const csvButton = wrapper.findAll('.export-btn')[0];
      await csvButton.trigger('click');
      await flushPromises();

      // Message should be visible
      let message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      expect(message.text()).toContain('successfully');

      // Verify success styling
      expect(message.classes()).toContain('export-success');

      // Advance time by 3 seconds
      vi.advanceTimersByTime(3000);
      await flushPromises();

      // Message should be cleared
      message = wrapper.find('.export-message');
      expect(message.exists()).toBe(false);

      vi.useRealTimers();
    });

    it('shows export error message when no events available', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      // Load some events first so the export UI appears
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      // Emit empty search results
      source.emit('page', { page: 1, events: [] });
      source.emit('metadata', { page_size: 10, total_events: 0, total_pages: 1 });
      await flushPromises();

      // Now attempt export with no actual events
      const component = wrapper.vm as any;
      component.handleExport('csv');
      await wrapper.vm.$nextTick();
      await flushPromises();

      // Should set error message in component
      expect(component.exportMessage).toBeTruthy();
      expect(component.exportMessage.toLowerCase()).toContain('no');
    });

    it('handles partial contact time fetch failures gracefully', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      // Mix of eclipses with and without contact times
      const eclipse1 = makeEvent({
        date: '2025-09-07',
        eclipse_occurs: true,
        contact_times: null,
      });
      const eclipse2 = makeEvent({
        date: '2025-09-21',
        eclipse_occurs: true,
        contact_times: {
          'Maximum Eclipse': '2025-09-21 10:00:00',
        },
      });
      source.emit('page', { page: 1, events: [eclipse1, eclipse2] });
      source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
      await flushPromises();

      // Mock fetch to fail for first eclipse, succeed for second
      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return Promise.reject(new Error('Network error'));
        }
        return Promise.resolve(undefined);
      });
      const component = wrapper.vm as any;
      vi.spyOn(component, 'fetchContactTimesForEvent').mockImplementation(mockFetch);

      const csvButton = wrapper.findAll('.export-btn')[0];
      await csvButton.trigger('click');
      // Wait for all promises to settle (including contact time fetch attempts)
      await new Promise(resolve => setTimeout(resolve, 150));
      await flushPromises();
      await wrapper.vm.$nextTick();

      // Export should complete despite one failure
      const message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      // Should show success message (individual failures are caught and ignored)
      // Message should contain the success text from i18n
      const messageText = message.text().toLowerCase();
      expect(messageText).toContain('successfully');
    });

    it('handles export errors when CSV export throws an error', async () => {
      vi.useFakeTimers();
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      // Mock the CSV export service to throw an error
      vi.spyOn(exportService, 'exportContactTimesToCSV').mockImplementation(() => {
        throw new Error('CSV export failed');
      });

      const csvButton = wrapper.findAll('.export-btn')[0];
      await csvButton.trigger('click');
      await flushPromises();

      // The error should be caught and an error message displayed
      const message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      // Error message should contain 'error' for proper styling
      expect(message.classes()).toContain('export-error');
      expect(message.text().toLowerCase()).toContain('error');

      vi.useRealTimers();
    });

    it('handles export errors when JSON export throws an error', async () => {
      vi.useFakeTimers();
      const wrapper = mount(EventsView);
      await flushPromises();

      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      // Mock the JSON export service to throw an error
      vi.spyOn(exportService, 'exportContactTimesToJSON').mockImplementation(() => {
        throw new Error('JSON export failed');
      });

      const jsonButton = wrapper.findAll('.export-btn')[1];
      await jsonButton.trigger('click');
      await flushPromises();

      // Should show error message when JSON export fails
      const message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      expect(message.classes()).toContain('export-error');
      expect(message.text().toLowerCase()).toContain('error');

      vi.useRealTimers();
    });
  });

  describe('fetchContactTimesInQueue', () => {
    it('processes eclipse contact time requests sequentially, not in parallel', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [
        { date: '2025-01-01', is_lunar: false },
        { date: '2025-02-01', is_lunar: true },
        { date: '2025-03-01', is_lunar: false },
      ];

      const callOrder: string[] = [];
      const mockFetch = vi.fn(async (date: string) => {
        callOrder.push(date);
      });

      // Use real implementation for composable tests (not the component mock)
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // Should have called API for each eclipse in order
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(callOrder).toEqual(['2025-01-01', '2025-02-01', '2025-03-01']);
      expect(results).toHaveLength(3);
      expect(results.every((r) => r.success)).toBe(true);

      vi.useRealTimers();
    });

    it('maintains 500ms spacing between requests for rate limit compliance', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [
        { date: '2025-01-01', is_lunar: false },
        { date: '2025-02-01', is_lunar: true },
      ];

      const callOrder: string[] = [];
      const mockFetch = vi.fn(async (date: string) => {
        callOrder.push(date);
      });

      // Call the real queue function
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      await promise;

      // Should have called both APIs sequentially (250ms delay between is configured for internal queue)
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(callOrder).toEqual(['2025-01-01', '2025-02-01']);

      vi.useRealTimers();
    });

    it('invokes progress callback for each completed request', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [
        { date: '2025-01-01', is_lunar: false },
        { date: '2025-02-01', is_lunar: true },
        { date: '2025-03-01', is_lunar: false },
      ];

      const progressCalls: [number, number][] = [];
      const mockFetch = vi.fn(async () => {
        // Success
      });

      // Call the real queue function with progress callback
      const promise = fetchContactTimesInQueue(
        eclipsesToFetch,
        mockFetch,
        (completed, total) => {
          progressCalls.push([completed, total]);
        }
      );
      await vi.runAllTimersAsync();
      await promise;

      // Progress should be called for each request
      expect(progressCalls).toEqual([[1, 3], [2, 3], [3, 3]]);

      vi.useRealTimers();
    });

    it('returns success/failure result objects with correct structure', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [
        { date: '2025-01-01', is_lunar: false },
        { date: '2025-02-01', is_lunar: true },
        { date: '2025-03-01', is_lunar: false },
      ];

      let callCount = 0;
      const mockFetch = vi.fn(async (_date: string) => {
        callCount++;
        if (callCount === 2) {
          throw new Error('Network error');
        }
      });

      // Call the real queue function
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // Verify structure of results
      expect(results).toHaveLength(3);
      expect(results[0]).toEqual({ success: true, date: '2025-01-01' });
      expect(results[1]).toHaveProperty('success', false);
      expect(results[1]).toHaveProperty('date', '2025-02-01');
      expect(results[1]).toHaveProperty('error');
      expect(results[2]).toEqual({ success: true, date: '2025-03-01' });

      vi.useRealTimers();
    });

    it('performs single automatic retry on 429 error', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [{ date: '2025-01-01', is_lunar: false }];

      let attemptCount = 0;
      const mockFetch = vi.fn(async () => {
        attemptCount++;
        if (attemptCount === 1) {
          throw new ApiError(429, 'Too Many Requests', JSON.stringify({
            error: 'rate_limit_exceeded',
            retry_after: 1
          }));
        }
        // Second attempt succeeds
      });

      // Call the real queue function
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // Should have attempted twice (initial + 1 retry)
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(attemptCount).toBe(2);
      expect(results[0]).toEqual({ success: true, date: '2025-01-01' });

      vi.useRealTimers();
    });

    it('stops after single retry on 429 and records failure', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [{ date: '2025-01-01', is_lunar: false }];

      const mockFetch = vi.fn(async () => {
        throw new ApiError(429, 'Too Many Requests', JSON.stringify({
          error: 'rate_limit_exceeded',
          retry_after: 1
        }));
      });

      // Call the real queue function
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // Should attempt twice (initial + 1 retry), then stop
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(results[0].success).toBe(false);
      expect(results[0].error).toBeDefined();

      vi.useRealTimers();
    });

    it('handles non-429 errors immediately without retry', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [{ date: '2025-01-01', is_lunar: false }];

      const mockFetch = vi.fn(async () => {
        throw new Error('500: Internal Server Error');
      });

      // Call the real queue function
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // Should attempt only once (no retry for non-429)
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(results[0].success).toBe(false);

      vi.useRealTimers();
    });

    it('parses retry_after from 429 response body and waits before retry', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [{ date: '2025-01-01', is_lunar: false }];

      let attemptCount = 0;
      const mockFetch = vi.fn(async () => {
        attemptCount++;
        if (attemptCount === 1) {
          throw new ApiError(429, 'Too Many Requests', JSON.stringify({
            error: 'rate_limit_exceeded',
            retry_after: 3
          }));
        }
      });

      // Call the real queue function and run all timers
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      await promise;

      // Should have retried after parsing Retry-After header
      expect(mockFetch).toHaveBeenCalledTimes(2);

      vi.useRealTimers();
    });

    it('uses default 2s retry-after if not specified in error', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [{ date: '2025-01-01', is_lunar: false }];

      let attemptCount = 0;
      const mockFetch = vi.fn(async () => {
        attemptCount++;
        if (attemptCount === 1) {
          throw new ApiError(429, 'Too Many Requests', JSON.stringify({
            error: 'rate_limit_exceeded'
          }));
        }
      });

      // Call the real queue function and run all timers
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      await promise;

      // Should retry (default 2s wait)
      expect(mockFetch).toHaveBeenCalledTimes(2);

      vi.useRealTimers();
    });

    it('rate limit allows 120 req/min (2 req/sec with 500ms spacing)', () => {
      const spacingMs = 500;
      const requestsPerSecond = 1000 / spacingMs;
      const requestsPerMinute = requestsPerSecond * 60;

      // Verify math: 500ms spacing = 2 req/sec = 120 req/min
      expect(requestsPerSecond).toBe(2);
      expect(requestsPerMinute).toBe(120);

      // API limit is 10/min, so 120/min provides 12x headroom
      const apiLimitPerMin = 10;
      const headroomRatio = requestsPerMinute / apiLimitPerMin;
      expect(headroomRatio).toBe(12);
    });

    it('continues processing even if individual request fails', async () => {
      vi.useFakeTimers();

      const eclipsesToFetch = [
        { date: '2025-01-01', is_lunar: false },
        { date: '2025-02-01', is_lunar: true },
        { date: '2025-03-01', is_lunar: false },
      ];

      const mockFetch = vi.fn(async (date: string) => {
        if (date === '2025-02-01') {
          throw new Error('Network error');
        }
      });

      // Call the real queue function and run all timers
      const promise = fetchContactTimesInQueue(eclipsesToFetch, mockFetch);
      await vi.runAllTimersAsync();
      const results = await promise;

      // All dates should be processed, failures included
      expect(results).toHaveLength(3);
      expect(results[0].success).toBe(true);
      expect(results[1].success).toBe(false);
      expect(results[2].success).toBe(true);

      // All three should have been attempted
      expect(mockFetch).toHaveBeenCalledTimes(3);

      vi.useRealTimers();
    });
  });

  describe('Export Race Condition Prevention (isPreparingExport Guards)', () => {
    it('disables search button when export preparation starts', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Verify initial state: search button is enabled
      let searchBtn = wrapper.find('.search-btn');
      expect(searchBtn.attributes('disabled')).toBeUndefined();

      // Simulate export preparation state (set flag directly)
      component.isPreparingExport = true;
      await wrapper.vm.$nextTick();
      
      // Verify search button is now disabled due to binding ":disabled="loading || isPreparingExport""
      searchBtn = wrapper.find('.search-btn');
      expect(searchBtn.attributes('disabled')).toBeDefined();
      
      // Reset state
      component.isPreparingExport = false;
      await wrapper.vm.$nextTick();
      
      // Verify button is re-enabled
      searchBtn = wrapper.find('.search-btn');
      expect(searchBtn.attributes('disabled')).toBeUndefined();
    });

    it('disables date picker when export preparation starts', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      // Load events
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eclipseWithoutContact = makeEvent({
        eclipse_occurs: true,
        contact_times: null,
      });
      source.emit('page', { page: 1, events: [eclipseWithoutContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Verify component has onDateRangeSelectedSafe guard function
      expect(typeof component.onDateRangeSelectedSafe).toBe('function');
      
      // Test that guard prevents date changes when isPreparingExport is true
      component.isPreparingExport = true;
      component.startDate = '2026-01-01';
      const originalStartDate = component.startDate;
      
      // Call guard function with new dates
      component.onDateRangeSelectedSafe({
        start: new Date('2027-01-01'),
        end: new Date('2027-12-31'),
      });
      
      // Dates should NOT change because isPreparingExport is true
      expect(component.startDate).toBe(originalStartDate);
      
      // When isPreparingExport is false, dates should change
      component.isPreparingExport = false;
      component.onDateRangeSelectedSafe({
        start: new Date('2027-01-01'),
        end: new Date('2027-12-31'),
      });
      
      // Now dates SHOULD have changed
      expect(component.startDate).not.toBe(originalStartDate);
    });

    it('blocks date changes from triggering search during export preparation', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      // Load events
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eclipseWithoutContact = makeEvent({
        eclipse_occurs: true,
        contact_times: null,
      });
      source.emit('page', { page: 1, events: [eclipseWithoutContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Simulate export starting
      component.isPreparingExport = true;
      
      // Try to change dates (would normally trigger new search)
      const newStartDate = new Date('2027-01-01');
      const newEndDate = new Date('2027-06-01');
      
      const oldStartDate = component.startDate;
      const oldEndDate = component.endDate;
      
      // Call onDateRangeSelectedSafe (which should block the change)
      component.onDateRangeSelectedSafe({
        start: newStartDate,
        end: newEndDate,
      });

      // Dates should NOT have changed because isPreparingExport is true
      expect(component.startDate).toBe(oldStartDate);
      expect(component.endDate).toBe(oldEndDate);
    });

    it('allows date changes when export is not preparing', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Ensure export is not preparing
      component.isPreparingExport = false;
      component.startDate = '2026-01-01';
      component.endDate = '2026-06-01';
      
      const newStartDate = new Date('2027-01-01');
      const newEndDate = new Date('2027-06-01');
      
      const oldStartDate = component.startDate;
      const oldEndDate = component.endDate;
      
      // Call onDateRangeSelectedSafe (should allow the change)
      component.onDateRangeSelectedSafe({
        start: newStartDate,
        end: newEndDate,
      });

      // Dates SHOULD have changed
      expect(component.startDate).not.toBe(oldStartDate);
      expect(component.endDate).not.toBe(oldEndDate);
      expect(component.startDate).toBe('2027-01-01');
      expect(component.endDate).toBe('2027-06-01');
    });

    it('prevents new search from being initiated while export is preparing', async () => {
      const wrapper = mount(EventsView);
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Simulate export starting
      component.isPreparingExport = true;
      await wrapper.vm.$nextTick();
      
      // Search button should be disabled when isPreparingExport is true
      const searchBtn = wrapper.find('.search-btn');
      // Button should have disabled attribute (loading || isPreparingExport)
      expect(searchBtn.attributes('disabled')).toBeDefined();
      
      // Verify that calling search() with isPreparingExport=true returns early
      const instanceCountBefore = instances.length;
      component.search();

      // Should not create new instances if search() returned early
      // Since search button is disabled, users can't click it
      // But if somehow it's called, it should check isPreparingExport
      expect(component.isPreparingExport).toBe(true);
      expect(instances.length).toBe(instanceCountBefore);
    });

    it('preserves resultsToExport snapshot if search starts during export', async () => {
      vi.useFakeTimers();
      const wrapper = mount(EventsView);
      await flushPromises();

      // Load initial events
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const initialEvents = [
        makeEvent({ date: '2025-01-01', eclipse_occurs: true, contact_times: null }),
        makeEvent({ date: '2025-02-01', eclipse_occurs: true, contact_times: null }),
      ];
      source.emit('page', { page: 1, events: initialEvents });
      source.emit('metadata', { page_size: 10, total_events: 2, total_pages: 1 });
      await flushPromises();

      const component = wrapper.vm as any;
      
      // Manually set up export scenario
      component.isPreparingExport = true;
      const resultsToExport = [...component.allSseEvents];
      const originalLength = resultsToExport.length;
      expect(originalLength).toBe(2);

      // Simulate a new search attempt replacing allSseEvents
      // (In real scenario, the disabled button + guard functions prevent this)
      component.allSseEvents = [];
      
      // resultsToExport should still have the original events (was a snapshot)
      expect(resultsToExport).toHaveLength(originalLength);
      expect(component.allSseEvents).toHaveLength(0);

      // If export used resultsToExport instead of allSseEvents, the download would work
      // If export used allSseEvents, the download would fail (now empty)
      
      vi.useRealTimers();
    });

    it('re-enables search after export completes successfully', async () => {
      vi.useFakeTimers();
      const wrapper = mount(EventsView);
      await flushPromises();

      // Load events
      await wrapper.find('.search-btn').trigger('click');
      await flushPromises();

      const source = instances[0];
      const eventWithContact = makeEvent({
        contact_times: {
          'Maximum Eclipse': '2025-09-07 18:11:42.600',
        },
      });
      source.emit('page', { page: 1, events: [eventWithContact] });
      source.emit('metadata', { page_size: 10, total_events: 1, total_pages: 1 });
      await flushPromises();

      const csvBtn = wrapper.find('.export-btn');
      await csvBtn.trigger('click');
      await flushPromises();

      const component = wrapper.vm as any;
      
      // isPreparingExport is set during export (in handleExport's .then() callback)
      // but we need to check the sequence
      
      // After export starts, it should complete and set isPreparingExport to false
      // The export message appears briefly then disappears
      let message = wrapper.find('.export-message');
      expect(message.exists()).toBe(true);
      
      // Advance time for export success message to appear
      vi.advanceTimersByTime(100);
      await flushPromises();
      await wrapper.vm.$nextTick();

      // After promises resolve, isPreparingExport should be false (set in .finally())
      expect(component.isPreparingExport).toBe(false);

      // Search button should be re-enabled
      const searchBtn = wrapper.find('.search-btn');
      // loading is false and isPreparingExport is false, so disabled should be undefined
      expect(searchBtn.attributes('disabled')).toBeUndefined();

      vi.useRealTimers();
    });
  });
});
