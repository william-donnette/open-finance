import {API_URL} from '@config';
import type {DataProvider} from '@refinedev/core';
import simpleRestDataProvider from '@refinedev/simple-rest';

/** Data provider Refine : route handlers `app/api/**` au format `@refinedev/simple-rest`. */
export const dataProviderBuilder = (): DataProvider => simpleRestDataProvider(API_URL);
