'use strict';

// Fixed ids and dates, so tests and demos always see the same data.
module.exports = [
  {
    id: 'T-1',
    title: 'Checkout fails with a 502 on mobile',
    description: 'Paying from the mobile app shows an error page. Desktop works.',
    status: 'open',
    priority: 'high',
    createdAt: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'T-2',
    title: 'Password reset email arrives late',
    description: 'The reset link takes about 20 minutes to arrive and has expired by then.',
    status: 'open',
    priority: 'medium',
    createdAt: '2026-12-03T11:30:00.000Z',
  },
  {
    id: 'T-3',
    title: 'Invoice PDF shows the wrong currency',
    description: 'Invoices for EUR customers show a dollar sign.',
    status: 'closed',
    priority: 'medium',
    createdAt: '2026-12-05T14:15:00.000Z',
  },
  {
    id: 'T-4',
    title: 'Add dark mode to the dashboard',
    description: 'Several customers asked for a dark theme.',
    status: 'open',
    priority: 'low',
    createdAt: '2026-12-08T08:45:00.000Z',
  },
  {
    id: 'T-5',
    title: 'Mobile app logs users out after an update',
    description: 'Users have to enter their password again after every release.',
    status: 'closed',
    priority: 'high',
    createdAt: '2026-12-10T16:20:00.000Z',
  },
];
