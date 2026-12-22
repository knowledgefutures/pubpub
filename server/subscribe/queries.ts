import { subscribeUser } from 'server/utils/mailchimp';

const NEWSLETTER_LIST = 'be26e45660';

export const subscribeToMailchimp = (email: string) => subscribeUser(email, NEWSLETTER_LIST, []);
