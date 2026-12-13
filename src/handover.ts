/** How `fg-certify` tells Playwright, and the processes it runs the tests in, what to do, and what they tell it. */

/** The file with the deployment to start, and to test. */
export const DEPLOYMENT_ENV = 'FG_CERTIFICATION_DEPLOYMENT'
/** Which of `suites/` to run. */
export const SUITE_ENV = 'FG_CERTIFICATION_SUITE'
/** Where to put traces. */
export const OUT_ENV = 'FG_CERTIFICATION_OUT'
/** The file to leave what each check found in, for `fg-certify` to add up. */
export const CHECKS_ENV = 'FG_CERTIFICATION_CHECKS'
/** An annotation on a check that could not look at everything there was. */
export const PARTIAL = 'partial'
