/** /privacy: public. Says only what this app really does; change it when the app changes. */
import { Link } from 'react-router';
import '../styles/privacy.css';

export function PrivacyPage() {
  return (
    <main className="privacy">
      <article className="privacy__sheet" aria-labelledby="privacy-title">
        <h1 id="privacy-title">Privacy</h1>
        <p>
          AIROID runs a home’s devices from a hub. This page says what the hub you are using keeps
          about you.
        </p>

        <h2>What is stored</h2>
        <ul>
          <li>Your username.</li>
          <li>Your email address, if you give one.</li>
          <li>
            Your password, only in a scrambled one-way form. Nobody can read it back, including the
            hub’s owner.
          </li>
          <li>If you use Google, your Google account id and the email address Google gave.</li>
          <li>Your networks, your devices, their names and their current state.</li>
          <li>
            Activity: what happened to devices and accounts. It is kept for 30 days unless the hub’s
            owner sets another period.
          </li>
          <li>
            Sessions: which browsers and phones are signed in, and when they were last seen. A
            session ends after 30 days at the latest.
          </li>
          <li>
            The hub’s technical log, which can record the network address a request came from.
          </li>
        </ul>

        <h2>Why</h2>
        <p>
          To sign you in, to get you back in if you forget your password, to show each person only
          their own devices, and to show what happened in a home.
        </p>

        <h2>Who can see it</h2>
        <ul>
          <li>You.</li>
          <li>
            People in your networks can see your username. Each network controls its activity.
          </li>
          <li>Admins manage who is in a network and what they may use.</li>
          <li>
            The hub’s owner manages accounts, can see usernames and email addresses, can reset a
            password, and has the hub’s stored data. If the hub runs online, the company hosting it
            stores that data for the owner.
          </li>
        </ul>

        <h2>Google and email</h2>
        <ul>
          <li>
            If you choose “Continue with Google”, your browser goes to Google, and the hub asks
            Google only for your account id and email address. Google then knows you signed in to
            this hub.
          </li>
          <li>
            If the hub can send mail, the mail service its owner set up receives your email address
            and the messages sent to you, such as a confirmation or password reset link.
          </li>
        </ul>

        <h2>Deleting your account</h2>
        <p>
          Sign in, open your account page and choose “Delete my account”. Your account, email
          address, Google link and sessions are removed. Devices stay with their network. Activity
          already recorded can still show your username until it expires, and backup copies of the
          hub’s data can hold it until they are replaced. The last admin of a network has to hand it
          over or delete it first.
        </p>
        <p>
          <Link to="/">Go to AIROID</Link>
        </p>
      </article>
    </main>
  );
}
