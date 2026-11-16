import type { Questionnaire } from 'anvil-core';

/** Illustrative questionnaire; the editor also supports starting with a blank resource. */
export const exampleQuestionnaire: Questionnaire = {
  resourceType: 'Questionnaire',
  id: 'patient-intake',
  name: 'PatientIntake',
  title: 'Patient intake',
  status: 'draft',
  version: '1.0.0',
  description:
    'A little context for a better conversation. Collect essential information before a first appointment.',
  item: [
    {
      linkId: 'about',
      type: 'group',
      text: 'About the patient',
      item: [
        { linkId: 'full-name', type: 'string', text: 'Full name', required: true },
        { linkId: 'birth-date', type: 'date', text: 'Date of birth', required: true },
        {
          linkId: 'contact-method',
          type: 'choice',
          text: 'Preferred contact method',
          answerOption: [
            { valueString: 'Email' },
            { valueString: 'Phone' },
            { valueString: 'No preference' },
          ],
        },
      ],
    },
    { linkId: 'visit', type: 'text', text: 'What would the patient like to discuss?' },
  ],
};
