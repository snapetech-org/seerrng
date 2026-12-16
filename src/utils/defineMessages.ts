import { defineMessages as intlDefineMessages } from 'react-intl';
import descriptors from './messageDescriptors';

export default function defineMessages<T extends Record<string, string>>(
  prefix: string,
  messages: T
) {
  const modifiedMessages = descriptors(prefix, messages);
  // FormatJS returns the same descriptor map. Preserve our exact generic
  // defaults rather than widening them to its optional typed-message metadata.
  intlDefineMessages(modifiedMessages);
  return modifiedMessages;
}
