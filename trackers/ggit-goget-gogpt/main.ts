import { mount } from 'svelte';
import TrackerApp from '$lib/components/TrackerApp.svelte';
import { config } from './config';

mount(TrackerApp, { target: document.getElementById('app')!, props: { config } });
