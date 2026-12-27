/**
 * This file contains the configuration used for customising the website, such as the folder to share,
 * the title, used Google fonts, site icons, contact info, etc.
 */
module.exports = {
  // This is what we use to identify who you are when you are initialising the website for the first time.
  // Make sure this is exactly the same as the email address you use to sign into your Microsoft account.
  // You can also put this in your Vercel's environment variable `NEXT_PUBLIC_USER_PRINCIPAL_NAME` if you worry about
  // your email being exposed in public.
  userPrincipalName: process.env.NEXT_PUBLIC_USER_PRINCIPAL_NAME || '',

  // [OPTIONAL] This is the website icon to the left of the title inside the navigation bar. It should be placed under the
  // /public directory of your GitHub project (not your OneDrive folder!), and referenced here by its relative path to /public.
  icon: '/icons/128.png',

  // Prefix for KV Storage
  kvPrefix: process.env.KV_PREFIX || '',

  // The name of your website. Present alongside your icon.
  title: "Dock",

  // The folder that you are to share publicly with onedrive-vercel-index. Use '/' if you want to share your root folder.
  baseDirectory: '/',

  // [OPTIONAL] This represents the maximum number of items to show in one page. Use it if you want to paginate the file list.
  maxItems: 100,

  // [OPTIONAL] This is the list of links to show in the navigation bar. Use it if you want to show links to other websites.
  links: [
    {
      name: 'GitHub',
      link: 'https://github.com/spencerwooo/onedrive-vercel-index',
    },
  ],

  // [OPTIONAL] This is the list of routes to protect with a password. Use it if you want to protect some folders.
  protectedRoutes: [''],

  // [OPTIONAL] Set this to 'link' if you want the file name to be a link to the file.
  // Set this to 'download' if you want the file name to be a link to download the file.
  // Set this to '' if you want the file name to be plain text.
  fileNameShowLink: '',

  // [OPTIONAL] Set this to 'link' if you want the file name to be a link to the file.
  // Set this to 'download' if you want the file name to be a link to download the file.
  // Set this to '' if you want the file name to be plain text.
  // The default value is 'link'.
  googleFontSans: 'Inter',

  // [OPTIONAL] The footer component. Use an empty string to hide the footer.
  footer: '',

  // [OPTIONAL] The email address to show in the footer. Leave it empty to hide it.
  email: '',

  // [OPTIONAL] The custom date formatting. Use the format of moment.js.
  // https://momentjs.com/docs/#/displaying/format/
  datetimeFormat: 'MMM DD YYYY',
}
