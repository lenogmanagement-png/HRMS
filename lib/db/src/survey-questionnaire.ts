/** Original supplied questionnaire. Agreement: Disagree=1, Neutral=3, Agree=5. */
export const ORIGINAL_QUESTIONS = [
  {
    id: "enps_q02",
    section: "enps-culture",
    label: "I feel valued at work.",
    column: 3,
  },
  {
    id: "enps_q07",
    section: "enps-culture",
    label: "The company culture aligns with my value.",
    column: 13,
  },
  {
    id: "enps_q06",
    section: "enps-teamwork",
    label: "I feel comfortable discussing my concerns with my manager.",
    column: 11,
  },
  {
    id: "enps_q08",
    section: "enps-teamwork",
    label: "I feel like a part of the team.",
    column: 15,
  },
  {
    id: "enps_q12",
    section: "enps-teamwork",
    label: "I am committed to helping our company achieve its goals.",
    column: 23,
  },
  {
    id: "enps_q04",
    section: "enps-growth",
    label: "I have opportunities to grow and develop within the company.",
    column: 7,
  },
  {
    id: "enps_q13",
    section: "enps-growth",
    label: "Our company provides opportunities for me to learn and grow.",
    column: 25,
  },
  {
    id: "enps_q03",
    section: "enps-rewards",
    label: "I am satisfied with my work-life balance.",
    column: 5,
  },
  {
    id: "enps_q05",
    section: "enps-rewards",
    label: "I have tools and resources I need to do my job effectively.",
    column: 9,
  },
  {
    id: "enps_q09",
    section: "enps-rewards",
    label: "I am satisfied with my compensation and benefits.",
    column: 17,
  },
  {
    id: "enps_q10",
    section: "enps-advocacy",
    label: "I would recommend our company as a place to work to others.",
    column: 19,
  },
  {
    id: "enps_q11",
    section: "enps-advocacy",
    label: "I am proud to work for our company.",
    column: 21,
  },
  {
    id: "enps_q14",
    section: "enps-advocacy",
    label:
      "I feel encouraged to advocate for our company as a good place to work.",
    column: 27,
  },
  {
    id: "enps_q15",
    section: "enps-advocacy",
    label: "I believe in and align with the values of our company.",
    column: 29,
  },
  {
    id: "enps_q16",
    section: "enps-advocacy",
    label: "I feel secure about my job in our company.",
    column: 31,
  },
  {
    id: "esi_a01",
    section: "esi-leadership",
    label: "I am satisfied with the effectiveness of our company’s leadership.",
    column: 1,
  },
  {
    id: "esi_a02",
    section: "esi-leadership",
    label:
      "The management effectively communicates company goals and objectives.",
    column: 3,
  },
  {
    id: "esi_a03",
    section: "esi-leadership",
    label: "I receive adequate support and guidance from my manager.",
    column: 5,
  },
  {
    id: "esi_a04",
    section: "esi-leadership",
    label:
      "I receive adequate recognition and appreciation from the management.",
    column: 7,
  },
  {
    id: "esi_a05",
    section: "esi-leadership",
    label: "The management supports my professional development and growth.",
    column: 9,
  },
  {
    id: "esi_a06",
    section: "esi-leadership",
    label: "The management handles employee concerns and issues effectively.",
    column: 11,
  },
  {
    id: "esi_a07",
    section: "esi-leadership",
    label:
      "I feel included in the decision-making process that affects my work.",
    column: 13,
  },
  {
    id: "esi_a08",
    section: "esi-leadership",
    label: "The management helps in balancing the workload effectively.",
    column: 15,
  },
  {
    id: "esi_a09",
    section: "esi-leadership",
    label:
      "The management provides a clear vision and strategy for the future.",
    column: 17,
  },
  {
    id: "esi_a10",
    section: "esi-leadership",
    label: "I am satisfied with how the management resolves conflicts.",
    column: 19,
  },
  {
    id: "esi_b01",
    section: "esi-environment",
    label: "I have a good working relationship with my colleagues.",
    column: 22,
  },
  {
    id: "esi_b02",
    section: "esi-environment",
    label:
      "I am satisfied with the level of teamwork and collaboration in my department.",
    column: 24,
  },
  {
    id: "esi_b03",
    section: "esi-environment",
    label: "The work environment is positive and supportive.",
    column: 26,
  },
  {
    id: "esi_b04",
    section: "esi-environment",
    label:
      "I am satisfied with the resources and tools to do my job effectively.",
    column: 28,
  },
  {
    id: "esi_b05",
    section: "esi-environment",
    label: "The company promotes a healthy work-life balance.",
    column: 30,
  },
  {
    id: "esi_b06",
    section: "esi-environment",
    label: "I am satisfied with my overall job role and responsibilities.",
    column: 32,
  },
  {
    id: "esi_b07",
    section: "esi-environment",
    label: "The work environment encourages innovation and creativity.",
    column: 34,
  },
  {
    id: "esi_b08",
    section: "esi-environment",
    label: "I feel safe and comfortable in my work environment.",
    column: 36,
  },
  {
    id: "esi_b09",
    section: "esi-environment",
    label: "I feel respected by my colleagues.",
    column: 38,
  },
  {
    id: "esi_b10",
    section: "esi-environment",
    label: "The work environment is flexible to accommodate personal needs.",
    column: 40,
  },
  {
    id: "esi_c01",
    section: "esi-client",
    label: "I have positive interactions with clients.",
    column: 43,
  },
  {
    id: "esi_c02",
    section: "esi-client",
    label: "I feel equipped to meet the needs and expectations of clients.",
    column: 45,
  },
  {
    id: "esi_c03",
    section: "esi-client",
    label:
      "The communication between the company and its clients is satisfactory.",
    column: 47,
  },
  {
    id: "esi_c04",
    section: "esi-client",
    label:
      "I feel that client feedback is valued and used to make improvements.",
    column: 49,
  },
  {
    id: "esi_c05",
    section: "esi-client",
    label:
      "I believe our clients are satisfied with the services/products we provide.",
    column: 51,
  },
  {
    id: "esi_c06",
    section: "esi-client",
    label: "I have good working relationships with our clients.",
    column: 53,
  },
  {
    id: "esi_c07",
    section: "esi-client",
    label: "I feel that our clients trust our services.",
    column: 55,
  },
  {
    id: "esi_c08",
    section: "esi-client",
    label: "I feel that our company provides excellent support to our clients.",
    column: 57,
  },
  {
    id: "esi_c09",
    section: "esi-client",
    label: "I understand the needs and requirements of our clients well.",
    column: 59,
  },
  {
    id: "esi_c10",
    section: "esi-client",
    label:
      "I feel like we manage to respond to client inquiries and requests promptly.",
    column: 61,
  },
  {
    id: "esi_d01",
    section: "esi-role",
    label: "I have no doubt that what I do on my job is really important.",
    column: 64,
  },
  {
    id: "esi_d02",
    section: "esi-role",
    label:
      "The amount of work I am expected to do is reasonable and manageable.",
    column: 66,
  },
  {
    id: "esi_d03",
    section: "esi-role",
    label: "My job provides a good variety of tasks and responsibilities.",
    column: 68,
  },
  {
    id: "esi_d04",
    section: "esi-role",
    label: "My job or responsibility is clearly described.",
    column: 70,
  },
  {
    id: "esi_d05",
    section: "esi-role",
    label: "I am allowed to make decisions related to my job.",
    column: 72,
  },
  {
    id: "esi_d06",
    section: "esi-role",
    label: "My job is challenging and exciting.",
    column: 74,
  },
  {
    id: "esi_d07",
    section: "esi-role",
    label: "The level of stress in my job is manageable.",
    column: 76,
  },
  {
    id: "esi_d08",
    section: "esi-role",
    label: "I am fairly compensated for the work I do.",
    column: 78,
  },
  {
    id: "esi_d09",
    section: "esi-role",
    label: "I receive regular feedback on my performance.",
    column: 80,
  },
  {
    id: "esi_d10",
    section: "esi-role",
    label: "I am able to adapt my role as the needs of the company change.",
    column: 82,
  },
] as const;
export function agreementPercentage(values: number[]): number | null {
  const valid = values.filter((v) => [1, 3, 5].includes(v));
  return valid.length
    ? Math.round((valid.filter((v) => v === 5).length / valid.length) * 1000) /
        10
    : null;
}
