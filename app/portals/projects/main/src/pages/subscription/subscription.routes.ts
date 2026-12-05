import { Routes } from '@angular/router';

export const SUBSCRIPTION_ROUTES: Routes = [
    { path: 'my-subscription', data: { breadcrumb: 'My subscription' }, loadComponent: () => import('./my-subscription/my-subscription').then((c) => c.MySubscription) }
];
